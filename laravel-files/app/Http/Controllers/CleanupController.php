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
     * The queue must hear back within 24 seconds (its 25-second visibility timeout minus one), and
     * the Function stops at 30. A run starts no batch of deletes after 15 seconds, and every request
     * it sends gives up at 22, so it answers in time and asks for the rest to come back.
     */
    private const STOP_AFTER_SECONDS = 15;

    private const FINISH_BY_SECONDS = 22;

    public function __invoke(Request $request, FileStore $store)
    {
        if (! QueueSignature::verify($request, config('files.queue_signing_secret'))) {
            return response()->json(['message' => 'Missing or invalid queue signature.'], 401);
        }

        $started = microtime(true);
        $result = $store->deleteExpired(
            CarbonImmutable::now(),
            $started + self::STOP_AFTER_SECONDS,
            $started + self::FINISH_BY_SECONDS,
        );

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
