<?php

// The app keeps no database, so the session lives in an encrypted cookie. The Laravel preset on
// Gigadrive Network sets the same driver; this makes a local run behave the same way.

// Over HTTPS (always the case on Gigadrive Network, which sets HTTPS=on) the session cookie takes
// the __Host- prefix: the browser then only accepts it Secure, on Path=/ and without a Domain, so
// another app under the same parent domain cannot plant or overwrite it.
$https = strtolower((string) ($_SERVER['HTTPS'] ?? '')) === 'on';

return [
    'driver' => 'cookie',
    'lifetime' => 60 * 24 * 7,
    'cookie' => $https ? '__Host-files_session' : 'files_session',
    'path' => '/',
    'domain' => null,
    'secure' => $https,
    'http_only' => true,
    'same_site' => 'lax',
];
