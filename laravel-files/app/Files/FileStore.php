<?php

namespace App\Files;

use Carbon\CarbonImmutable;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Pool;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Everything the app does with the `files` bucket, through File Storage's REST API.
 *
 * Inside a deployed Function the platform sets GIGADRIVE_CLIENT_ID and GIGADRIVE_CLIENT_SECRET, an
 * OAuth client that acts as this deployment. Its token may list objects, open upload sessions, mint
 * signed URLs and delete objects in the Function's own environment, so the app needs no key.
 */
final class FileStore
{
    /** Objects per listing page; the API allows up to 1,000. */
    private const PAGE_SIZE = 500;

    /** Deletes sent at once during the clean-up. */
    private const DELETE_CONCURRENCY = 10;

    /** During a clean-up run, the moment by which every request must have finished. */
    private ?float $finishBy = null;

    /** The variables the API client needs that are not set. Empty inside a deployed Function. */
    public function missingSettings(): array
    {
        $settings = [
            'GIGADRIVE_CLIENT_ID' => config('files.storage.client_id'),
            'GIGADRIVE_CLIENT_SECRET' => config('files.storage.client_secret'),
            'GIGADRIVE_APPLICATION_ID' => config('files.storage.application_id'),
        ];

        return array_keys(array_filter($settings, fn ($value) => blank($value)));
    }

    /**
     * Every file the app wrote, newest first.
     *
     * @return list<StoredFile>
     */
    public function all(): array
    {
        $files = [];
        foreach ($this->objects() as $object) {
            if ($file = StoredFile::fromObject($object)) {
                $files[] = $file;
            }
        }

        usort($files, fn (StoredFile $a, StoredFile $b) => $b->uploadedAt <=> $a->uploadedAt);

        return $files;
    }

    /** The stored object behind a key, or null when there is none. */
    public function find(string $key): ?StoredFile
    {
        foreach ($this->objects($key) as $object) {
            if ($object['key'] === $key) {
                return StoredFile::fromObject($object);
            }
        }

        return null;
    }

    /**
     * Opens an upload session for one file and returns the tus URL the browser sends the bytes to.
     * The session is good for this key, exactly this many bytes and this SHA-256: File Storage
     * refuses a byte past the declared length and rejects the upload if the digest differs.
     *
     * @return array{url: string, expiresAt: string}
     */
    public function createUpload(StoredFile $file, int $size, string $sha256, string $contentType): array
    {
        $response = $this->send('Opening the upload session', fn (PendingRequest $http) => $http->post($this->bucketPath('/uploads'), [
            'key' => $file->key,
            'contentLength' => $size,
            'checksumSha256' => $sha256,
            'contentType' => $contentType,
        ]));

        $url = $response->json('upload.url');
        if (! is_string($url)) {
            throw new FileStorageException('File Storage opened the upload session without an upload URL.');
        }

        return ['url' => $url, 'expiresAt' => (string) $response->json('session.expiresAt')];
    }

    /** A signed URL for the object that works for five minutes. */
    public function downloadUrl(StoredFile $file): string
    {
        $response = $this->send('Signing the download URL', fn (PendingRequest $http) => $http->get(
            $this->bucketPath("/objects/{$file->objectId}/access-url"),
            ['expiresInSeconds' => 300],
        ));

        return (string) $response->json('url');
    }

    /** Moves the object to the bucket's trash, where it stays restorable for 30 days. */
    public function delete(StoredFile $file): void
    {
        $this->send(
            'Deleting the file',
            fn (PendingRequest $http) => $http->delete($this->bucketPath("/objects/{$file->objectId}")),
            allowNotFound: true,
        );
    }

    /**
     * Deletes files whose retention has ended, ten at a time.
     *
     * The API lists keys in byte order, and every key starts with its expiry, so the expired files
     * come first: the walk stops at the first file that is still within its retention. No batch
     * starts after $stopAfter, and every request, a batch's deletes included, gives up at $finishBy.
     *
     * @return array{deleted: int, done: bool}
     */
    public function deleteExpired(CarbonImmutable $now, float $stopAfter, float $finishBy): array
    {
        $this->finishBy = $finishBy;
        $deleted = 0;
        $batch = [];

        try {
            foreach ($this->objects() as $object) {
                $file = StoredFile::fromObject($object);
                if ($file === null) {
                    continue;
                }
                if (! $file->isExpired($now)) {
                    break;
                }

                $batch[] = $file;
                if (count($batch) === self::DELETE_CONCURRENCY) {
                    if (microtime(true) >= $stopAfter) {
                        return ['deleted' => $deleted, 'done' => false];
                    }
                    $deleted += $this->deleteBatch($batch);
                    $batch = [];
                }
            }

            if ($batch !== [] && microtime(true) >= $stopAfter) {
                return ['deleted' => $deleted, 'done' => false];
            }
            $deleted += $this->deleteBatch($batch);

            return ['deleted' => $deleted, 'done' => true];
        } finally {
            $this->finishBy = null;
        }
    }

    /** @param list<StoredFile> $files */
    private function deleteBatch(array $files): int
    {
        if ($files === []) {
            return 0;
        }

        $token = $this->token();
        $responses = Http::pool(fn (Pool $pool) => array_map(
            fn (StoredFile $file) => $this->configure($pool->as($file->key), $token)
                ->delete($this->bucketPath("/objects/{$file->objectId}")),
            $files,
        ));

        foreach ($responses as $key => $response) {
            if (! $response instanceof Response) {
                throw new FileStorageException("Deleting {$key} failed: ".$response->getMessage());
            }
            if ($response->failed() && $response->status() !== 404) {
                throw FileStorageException::fromResponse("Deleting {$key}", $response);
            }
        }

        return count($files);
    }

    /**
     * Every object in the bucket, or under a prefix, one page at a time.
     *
     * The API groups keys at "/" unless told otherwise. These keys never contain "|", so using it as
     * the delimiter turns the grouping off and lists every object with its size and upload time.
     *
     * @return \Generator<int, array<string, mixed>>
     */
    private function objects(string $prefix = ''): \Generator
    {
        $cursor = null;
        do {
            $query = array_filter([
                'prefix' => $prefix,
                'delimiter' => '|',
                'limit' => self::PAGE_SIZE,
                'cursor' => $cursor,
            ], fn ($value) => $value !== null && $value !== '');

            $page = $this->send('Listing the bucket', fn (PendingRequest $http) => $http->get($this->bucketPath('/objects'), $query));

            foreach ($page->json('items') ?? [] as $object) {
                yield $object;
            }
            $cursor = $page->json('nextCursor');
        } while (is_string($cursor) && $cursor !== '');
    }

    /** Sends a request with the current token, and once more with a fresh token after a 401. */
    private function send(string $label, callable $request, bool $allowNotFound = false): Response
    {
        $response = $request($this->configure(Http::createPendingRequest(), $this->token()));
        if ($response->status() === 401) {
            $response = $request($this->configure(Http::createPendingRequest(), $this->token(fresh: true)));
        }

        if ($response->successful() || ($allowNotFound && $response->status() === 404)) {
            return $response;
        }

        throw FileStorageException::fromResponse($label, $response);
    }

    private function configure(PendingRequest $http, string $token): PendingRequest
    {
        $environment = config('files.storage.environment');

        return $http
            ->baseUrl(config('files.storage.api'))
            ->withToken($token)
            ->acceptJson()
            ->connectTimeout($this->seconds(5))
            ->timeout($this->seconds(15))
            ->withQueryParameters(filled($environment) ? ['environment' => $environment] : []);
    }

    /**
     * A token for the Function's credential from the client credentials grant. It lasts five
     * minutes, and each copy of the Function keeps it in its file cache until a minute before.
     */
    private function token(bool $fresh = false): string
    {
        $clientId = (string) config('files.storage.client_id');
        $cacheKey = 'file-storage-token:'.hash('sha256', $clientId);

        if (! $fresh && is_string($cached = Cache::get($cacheKey))) {
            return $cached;
        }

        $response = Http::asForm()
            ->withBasicAuth($clientId, (string) config('files.storage.client_secret'))
            ->acceptJson()
            ->connectTimeout($this->seconds(5))
            ->timeout($this->seconds(10))
            ->post(config('files.storage.api').'/oauth2/token', ['grant_type' => 'client_credentials']);

        $token = $response->json('access_token');
        if ($response->failed() || ! is_string($token)) {
            throw FileStorageException::fromResponse('Getting a token for the Function credential', $response);
        }

        Cache::put($cacheKey, $token, max(30, (int) $response->json('expires_in', 300) - 60));

        return $token;
    }

    /** A request's time limit, cut down to what is left of the clean-up's time. */
    private function seconds(float $limit): float
    {
        if ($this->finishBy === null) {
            return $limit;
        }

        return max(0.5, min($limit, $this->finishBy - microtime(true)));
    }

    private function bucketPath(string $path): string
    {
        $application = config('files.storage.application_id');
        $bucket = config('files.storage.bucket');

        return "/applications/{$application}/storage/buckets/{$bucket}{$path}";
    }
}
