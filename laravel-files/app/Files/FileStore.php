<?php

namespace App\Files;

use Carbon\CarbonImmutable;
use Illuminate\Filesystem\AwsS3V3Adapter;
use Illuminate\Support\Facades\Storage;
use League\Flysystem\FileAttributes;

/**
 * Everything the app does with the bucket, through Laravel's `files` disk.
 */
final class FileStore
{
    /** The variables the disk needs that are not set yet. Empty when the app can reach the bucket. */
    public function missingSettings(): array
    {
        $settings = [
            'AWS_ACCESS_KEY_ID' => config('filesystems.disks.files.key'),
            'AWS_SECRET_ACCESS_KEY' => config('filesystems.disks.files.secret'),
            'GIGADRIVE_STORAGE_FILES_SLUG' => config('filesystems.disks.files.bucket'),
        ];

        return array_keys(array_filter($settings, fn ($value) => blank($value)));
    }

    /**
     * Every file the app wrote, newest first. One paged ListObjectsV2 walk, no extra request per file.
     *
     * @return list<StoredFile>
     */
    public function all(): array
    {
        $files = [];

        foreach ($this->disk()->getDriver()->listContents('', true) as $entry) {
            if (! $entry instanceof FileAttributes) {
                continue;
            }

            $file = StoredFile::fromKey($entry->path(), $entry->fileSize() ?? 0, $entry->lastModified());
            if ($file !== null) {
                $files[] = $file;
            }
        }

        usort($files, fn (StoredFile $a, StoredFile $b) => $b->uploadedAt <=> $a->uploadedAt);

        return $files;
    }

    /**
     * A presigned PUT URL the browser sends the file to, so the bytes never pass through PHP. The
     * signature covers the bucket, the key and the expiry; the size is checked when the URL is
     * handed out, since a presigned PUT cannot cap it.
     *
     * @return array{url: string, headers: array<string, string>}
     */
    public function uploadUrl(StoredFile $file, string $contentType): array
    {
        $upload = $this->disk()->temporaryUploadUrl($file->key, now()->addMinutes(15));

        return ['url' => $upload['url'], 'headers' => ['Content-Type' => $contentType]];
    }

    public function exists(StoredFile $file): bool
    {
        return $this->disk()->exists($file->key);
    }

    /** A presigned GET URL that lasts five minutes and saves the file under its own name. */
    public function downloadUrl(StoredFile $file): string
    {
        return $this->disk()->temporaryUrl($file->key, now()->addMinutes(5), [
            'ResponseContentDisposition' => 'attachment; filename="'.$file->name.'"',
        ]);
    }

    /** Deleting is a soft delete: File Storage keeps the object in the bucket's trash for 30 days. */
    public function delete(StoredFile $file): void
    {
        $this->disk()->delete($file->key);
    }

    /** Deletes every file whose retention has ended, 1,000 keys per DeleteObjects request. */
    public function deleteExpired(CarbonImmutable $now): int
    {
        $expired = array_values(array_filter($this->all(), fn (StoredFile $file) => $file->isExpired($now)));

        foreach (array_chunk($expired, 1000) as $batch) {
            $result = $this->disk()->getClient()->deleteObjects([
                'Bucket' => config('filesystems.disks.files.bucket'),
                'Delete' => [
                    'Objects' => array_map(fn (StoredFile $file) => ['Key' => $file->key], $batch),
                    'Quiet' => true,
                ],
            ]);

            $errors = $result->get('Errors') ?? [];
            if ($errors !== []) {
                throw new \RuntimeException(sprintf(
                    'Could not delete %d of %d expired files, first error: %s',
                    count($errors),
                    count($batch),
                    $errors[0]['Message'] ?? $errors[0]['Code'] ?? 'unknown',
                ));
            }
        }

        return count($expired);
    }

    private function disk(): AwsS3V3Adapter
    {
        /** @var AwsS3V3Adapter */
        return Storage::disk('files');
    }
}
