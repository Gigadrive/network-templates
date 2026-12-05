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
    /**
     * Seconds one delivery spends deleting. The queue's visibility timeout is 25 seconds and the
     * Function stops at 30, so a run stops well before either and asks for the rest to come back.
     */
    private const TIME_BUDGET_SECONDS = 15;

    public function __invoke(Request $request, FileStore $store)
    {
        if (! QueueSignature::verify($request, config('files.queue_signing_secret'))) {
            return response()->json(['message' => 'Missing or invalid queue signature.'], 401);
        }

        $started = microtime(true);
        $result = $store->deleteExpired(CarbonImmutable::now(), $started + self::TIME_BUDGET_SECONDS);

        Log::info('Clean-up deleted expired files', [
            'deleted' => $result['deleted'],
            'done' => $result['done'],
            'seconds' => round(microtime(true) - $started, 2),
            'message_id' => $request->header('x-gigadrive-queue-message-id'),
            'schedule_time' => $request->header('x-schedule-time'),
        ]);

        // More expired files than one delivery can delete: the queue delivers the same message again
        // a second later, without spending an attempt, and the next run carries on.
        $headers = $result['done'] ? [] : ['x-gigadrive-queue-retry-after' => '1'];

        return response()->json($result, 200, $headers);
    }
}
