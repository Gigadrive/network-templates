<?php

namespace App\Files;

use Illuminate\Http\Client\Response;
use RuntimeException;

/** A File Storage call that failed, with the status and the start of the API's answer. */
final class FileStorageException extends RuntimeException
{
    public static function fromResponse(string $what, Response $response): self
    {
        $detail = $response->json('error') ?? $response->json('message') ?? substr(trim($response->body()), 0, 200);

        return new self(sprintf('%s failed (%d)%s', $what, $response->status(), $detail ? ': '.$detail : '.'));
    }
}
