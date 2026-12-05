<?php

namespace App\Http\Controllers;

use App\Files\FileStore;
use App\Files\StoredFile;
use Aws\Exception\AwsException;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\URL;
use Illuminate\Validation\Rule;
use Throwable;

class FileController
{
    public function __construct(private FileStore $store) {}

    /** The file list, read from the bucket on every visit. */
    public function index()
    {
        $missing = $this->store->missingSettings();
        $files = [];
        $error = null;

        if ($missing === []) {
            try {
                $files = $this->store->all();
            } catch (Throwable $e) {
                report($e);
                $error = 'The bucket could not be listed: '.self::describe($e);
            }
        }

        return view('files', [
            'missing' => $missing,
            'error' => $error,
            'files' => array_map(fn (StoredFile $file) => [
                'file' => $file,
                'shareUrl' => self::shareUrl($file),
            ], $files),
            'totalBytes' => array_sum(array_map(fn (StoredFile $file) => $file->size, $files)),
            'retentionDays' => config('files.retention_days'),
            'defaultRetention' => config('files.default_retention_days'),
            'maxUploadBytes' => config('files.max_upload_bytes'),
        ]);
    }

    /** Picks the key for a new file and returns a presigned URL the browser uploads it to. */
    public function createUpload(Request $request)
    {
        // JSON only: a plain HTML form from another site cannot send this content type.
        abort_unless($request->isJson(), 415, 'Send the upload request as application/json.');

        $input = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'size' => ['required', 'integer', 'min:1', 'max:'.config('files.max_upload_bytes')],
            'type' => ['nullable', 'string', 'max:127', 'regex:#^[\w.+-]+/[\w.+-]+$#'],
            'retention' => ['required', 'integer', Rule::in(config('files.retention_days'))],
        ], [
            'size.max' => 'Files can be up to '.StoredFile::humanSize(config('files.max_upload_bytes')).'.',
            'size.min' => 'This file is empty.',
        ]);

        if ($this->store->missingSettings() !== []) {
            return response()->json(['message' => 'The S3 credential is not set up yet.'], 503);
        }

        $file = StoredFile::create($input['name'], (int) $input['retention'], CarbonImmutable::now());

        try {
            $upload = $this->store->uploadUrl($file, $input['type'] ?: 'application/octet-stream');
        } catch (Throwable $e) {
            report($e);

            return response()->json(['message' => 'Could not prepare the upload: '.self::describe($e)], 502);
        }

        return response()->json([
            'key' => $file->key,
            'url' => $upload['url'],
            'headers' => $upload['headers'],
        ]);
    }

    /**
     * The share link. Laravel's `signed` middleware has already checked the signature and that the
     * link has not expired; each click mints a fresh five-minute URL for the object itself.
     */
    public function download(string $stamp, string $id, string $name)
    {
        $file = StoredFile::fromKey("{$stamp}/{$id}/{$name}");
        abort_if($file === null || $this->store->missingSettings() !== [], 404);

        try {
            $exists = $this->store->exists($file);
        } catch (Throwable $e) {
            report($e);
            abort(502, 'The bucket could not be reached.');
        }
        abort_unless($exists, 404);

        return redirect()->away($this->store->downloadUrl($file));
    }

    public function destroy(string $stamp, string $id, string $name)
    {
        $file = StoredFile::fromKey("{$stamp}/{$id}/{$name}");
        abort_if($file === null, 404);

        try {
            $this->store->delete($file);
        } catch (Throwable $e) {
            report($e);

            return back()->with('error', 'Could not delete '.$file->name.': '.self::describe($e));
        }

        return back()->with('status', $file->name.' was deleted.');
    }

    /** A link anyone can open until the file's retention ends. */
    private static function shareUrl(StoredFile $file): string
    {
        return URL::temporarySignedRoute('files.download', $file->expiresAt, $file->routeParameters());
    }

    /** The S3 error code when there is one, such as InvalidAccessKeyId, otherwise the message. */
    private static function describe(Throwable $e): string
    {
        for ($current = $e; $current !== null; $current = $current->getPrevious()) {
            if ($current instanceof AwsException && $current->getAwsErrorCode()) {
                return $current->getAwsErrorCode().'. '.($current->getAwsErrorMessage() ?: '');
            }
        }

        return $e->getMessage();
    }
}
