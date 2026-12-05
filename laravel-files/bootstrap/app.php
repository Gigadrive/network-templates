<?php

use App\Http\Middleware\RequirePassword;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The queue posts nightly clean-up runs here. It sends no CSRF token; the route checks the
        // delivery's signature instead (see CleanupController).
        $middleware->validateCsrfTokens(except: ['queues/cleanup']);

        $middleware->alias(['password' => RequirePassword::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        //
    })->create();
