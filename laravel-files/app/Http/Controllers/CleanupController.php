<?php

namespace App\Http\Controllers;

use App\Files\FileStore;
use App\Files\QueueSignature;
use Carbon\CarbonImmutable;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;

/**
 * The push consumer of the `cleanup` queue. The nightly schedule in gigadrive.yaml sends a message,
 * and the platform posts it here. Answering 2xx acknowledges it; an exception answers 500, and the
 * queue retries the run with backoff.
 */
class CleanupController
{
    public function __invoke(Request $request, FileStore $store)
    {
        if (! QueueSignature::verify($request, config('files.queue_signing_secret'))) {
            return response()->json(['message' => 'Missing or invalid queue signature.'], 401);
        }

        if ($store->missingSettings() !== []) {
            // Nothing can be uploaded before the S3 credential is set either, so there is nothing to
            // delete. Acknowledge the message; the next night's run checks again.
            Log::warning('Clean-up skipped: the S3 credential is not configured');

            return response()->json(['deleted' => 0, 'skipped' => 'S3 credential not configured.']);
        }

        $deleted = $store->deleteExpired(CarbonImmutable::now());

        Log::info('Clean-up deleted expired files', [
            'deleted' => $deleted,
            'message_id' => $request->header('x-gigadrive-queue-message-id'),
            'schedule_time' => $request->header('x-schedule-time'),
        ]);

        return response()->json(['deleted' => $deleted]);
    }
}
