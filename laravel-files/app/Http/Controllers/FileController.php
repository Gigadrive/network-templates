<?php

namespace App\Http\Controllers;

use App\Files\FileStore;
use App\Files\StoredFile;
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
                $error = 'The bucket could not be listed. '.$e->getMessage();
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

    /**
     * Picks the key for a new file and opens an upload session for it. The browser then sends the
     * bytes to the session's URL itself, so they never pass through this Function.
     */
    public function createUpload(Request $request)
    {
        // JSON only: a plain HTML form from another site cannot send this content type.
        abort_unless($request->isJson(), 415, 'Send the upload request as application/json.');

        $input = $request->validate([
            'name' => ['required', 'string', 'max:255'],
            'size' => ['required', 'integer', 'min:1', 'max:'.config('files.max_upload_bytes')],
            'sha256' => ['required', 'string', 'regex:/^[0-9a-f]{64}\z/'],
            'type' => ['nullable', 'string', 'max:127', 'regex:#^[\w.+-]+/[\w.+-]+\z#'],
            'retention' => ['required', 'integer', Rule::in(config('files.retention_days'))],
        ], [
            'size.max' => 'Files can be up to '.StoredFile::humanSize(config('files.max_upload_bytes')).'.',
            'size.min' => 'This file is empty.',
            'sha256.regex' => 'The checksum is not a SHA-256 hex digest.',
        ]);

        if ($this->store->missingSettings() !== []) {
            return response()->json(['message' => 'File Storage is not configured for this copy of the app.'], 503);
        }

        $file = StoredFile::create($input['name'], (int) $input['retention'], CarbonImmutable::now());

        try {
            $upload = $this->store->createUpload(
                $file,
                (int) $input['size'],
                $input['sha256'],
                $input['type'] ?: 'application/octet-stream',
            );
        } catch (Throwable $e) {
            report($e);

            return response()->json(['message' => $e->getMessage()], 502);
        }

        return response()->json(['key' => $file->key, ...$upload]);
    }

    /**
     * The share link. Laravel's `signed` middleware has already checked the signature and that the
     * link has not expired; each click mints a fresh five-minute URL for the object itself.
     */
    public function download(string $stamp, string $id, string $name)
    {
        abort_if($this->store->missingSettings() !== [], 404);

        try {
            $file = $this->store->find("{$stamp}/{$id}/{$name}");
            $url = $file === null ? null : $this->store->downloadUrl($file);
        } catch (Throwable $e) {
            report($e);
            abort(502, 'The bucket could not be reached.');
        }

        abort_if($url === null, 404);

        return redirect()->away($url);
    }

    public function destroy(string $stamp, string $id, string $name)
    {
        try {
            $file = $this->store->find("{$stamp}/{$id}/{$name}");
            if ($file === null) {
                return back()->with('error', 'That file no longer exists.');
            }
            $this->store->delete($file);
        } catch (Throwable $e) {
            report($e);

            return back()->with('error', 'Could not delete '.$name.'. '.$e->getMessage());
        }

        return back()->with('status', $file->name.' was deleted.');
    }

    /**
     * A link anyone can open until the file's retention ends. The signature covers the path and the
     * query but not the host, so the link works on every address of this environment, and it
     * starts with SHARE_BASE_URL when that is set.
     */
    private static function shareUrl(StoredFile $file): string
    {
        $path = URL::temporarySignedRoute('files.download', $file->expiresAt, $file->routeParameters(), absolute: false);

        return (config('files.share_base_url') ?: request()->root()).$path;
    }
}
