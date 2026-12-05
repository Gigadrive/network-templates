<?php

namespace App\Http\Controllers;

use App\Http\Middleware\RequirePassword;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;

class SessionController
{
    public function create()
    {
        return view('login', ['passwordSet' => filled(config('files.password'))]);
    }

    public function store(Request $request)
    {
        $password = (string) config('files.password');
        if ($password === '') {
            return back()->withErrors(['password' => 'Set FILES_PASSWORD for this environment first.']);
        }

        // Five tries a minute per address. The counter lives in the file cache of the copy of the
        // Function that answers, and each running copy counts on its own, which still slows down
        // guessing a long password.
        $throttleKey = 'sign-in:'.$request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = RateLimiter::availableIn($throttleKey);

            return back()->withErrors(['password' => "Too many tries. Try again in {$seconds} seconds."]);
        }

        // Compare hashes so the comparison takes the same time whatever the length of either value.
        $given = (string) $request->input('password', '');
        if (! hash_equals(hash('sha256', $password), hash('sha256', $given))) {
            RateLimiter::hit($throttleKey, 60);
            usleep(500_000);

            return back()->withErrors(['password' => 'That password is not right.']);
        }

        RateLimiter::clear($throttleKey);
        // A new session ID, and the cookie that held the old session's data is removed.
        $request->session()->regenerate(destroy: true);
        $request->session()->put([
            'signed_in_with' => RequirePassword::fingerprint($password),
            'signed_in_at' => time(),
        ]);

        return redirect()->route('files.index');
    }

    public function destroy(Request $request)
    {
        $request->session()->invalidate();
        $request->session()->regenerateToken();

        return redirect()->route('login');
    }
}
