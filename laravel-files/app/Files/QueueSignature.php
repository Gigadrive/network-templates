<?php

namespace App\Files;

use Illuminate\Http\Request;

/**
 * Checks the signature Gigadrive Network puts on every push delivery from a queue.
 *
 * The header reads `t=<unix ms>,v1=<hex>`. The signature is an HMAC-SHA256, keyed with the
 * environment's GIGADRIVE_QUEUE_SIGNING_SECRET, over the timestamp, the queue name, the message ID,
 * the attempt and the SHA-256 of the raw body, joined with dots.
 * https://docs.gigadrive.de/network/queues/push-consumers#verify-a-signature-without-the-sdk
 */
final class QueueSignature
{
    private const TOLERANCE_MS = 5 * 60 * 1000;

    public static function verify(Request $request, ?string $secret): bool
    {
        if (blank($secret)) {
            return false;
        }

        $fields = [];
        foreach (explode(',', (string) $request->header('x-gigadrive-queue-signature')) as $part) {
            [$name, $value] = array_pad(explode('=', trim($part), 2), 2, '');
            $fields[$name] = $value;
        }

        $timestamp = $fields['t'] ?? '';
        $signature = $fields['v1'] ?? '';
        if (! ctype_digit($timestamp) || $signature === '') {
            return false;
        }
        if (abs((int) floor(microtime(true) * 1000) - (int) $timestamp) > self::TOLERANCE_MS) {
            return false;
        }

        $payload = implode('.', [
            $timestamp,
            (string) $request->header('x-gigadrive-queue-name'),
            (string) $request->header('x-gigadrive-queue-message-id'),
            (string) $request->header('x-gigadrive-queue-attempt'),
            hash('sha256', $request->getContent()),
        ]);

        return hash_equals(hash_hmac('sha256', $payload, $secret), strtolower($signature));
    }
}
