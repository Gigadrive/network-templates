<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Lets a request through when its session signed in with the current FILES_PASSWORD within the
 * last seven days. The session keeps a hash of the password it signed in with, so changing the
 * password signs everyone out, and the time it signed in, so a copied cookie stops working.
 */
class RequirePassword
{
    public const MAX_SESSION_AGE_SECONDS = 7 * 24 * 60 * 60;

    public static function fingerprint(string $password): string
    {
        return hash_hmac('sha256', $password, (string) config('app.key'));
    }

    public function handle(Request $request, Closure $next): Response
    {
        $password = (string) config('files.password');
        $session = $request->session();
        $signedInAt = (int) $session->get('signed_in_at', 0);

        $signedIn = $password !== ''
            && hash_equals(self::fingerprint($password), (string) $session->get('signed_in_with'))
            && $signedInAt > time() - self::MAX_SESSION_AGE_SECONDS
            && $signedInAt <= time() + 60;

        if (! $signedIn) {
            $session->forget(['signed_in_with', 'signed_in_at']);

            return $request->expectsJson()
                ? response()->json(['message' => 'Sign in again to continue.'], 401)
                : redirect()->route('login');
        }

        return $next($request);
    }
}
