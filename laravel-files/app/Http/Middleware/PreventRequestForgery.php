<?php

namespace App\Http\Middleware;

use Illuminate\Foundation\Http\Middleware\PreventRequestForgery as Middleware;

/**
 * Laravel's CSRF check, without the XSRF-TOKEN cookie. Forms send the token as `_token` and
 * app.js sends it from the page's csrf-token meta tag, so no script needs to read it from a
 * cookie, and every cookie the app sets stays HttpOnly.
 */
class PreventRequestForgery extends Middleware
{
    /** The queue posts clean-up runs here without a token; the route checks their signature. */
    protected $except = ['queues/cleanup'];

    protected $addHttpCookie = false;
}
