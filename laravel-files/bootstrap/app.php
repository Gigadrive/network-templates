<?php

use App\Http\Middleware\PreventRequestForgery;
use App\Http\Middleware\RequirePassword;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery as LaravelPreventRequestForgery;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        // The same CSRF check, without the XSRF-TOKEN cookie, and skipping the queue's route.
        $middleware->web(replace: [LaravelPreventRequestForgery::class => PreventRequestForgery::class]);

        $middleware->alias(['password' => RequirePassword::class]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        //
    })->create();
