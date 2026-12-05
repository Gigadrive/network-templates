<?php

return [

    // The password for uploading, listing and deleting files. Without it nobody can sign in.
    'password' => env('FILES_PASSWORD'),

    // The secret that signs this environment's queue deliveries, set by the platform.
    'queue_signing_secret' => env('GIGADRIVE_QUEUE_SIGNING_SECRET'),

    // File Storage's REST API, reached as the Function itself. Every deployed Function gets its own
    // OAuth client, which may list, upload, sign and delete the objects in its environment's
    // buckets. https://docs.gigadrive.de/network/oidc-federation/scopes
    'storage' => [
        'api' => rtrim((string) env('GIGADRIVE_API_BASE_URL', 'https://api.gigadrive.network'), '/'),
        'client_id' => env('GIGADRIVE_CLIENT_ID'),
        'client_secret' => env('GIGADRIVE_CLIENT_SECRET'),
        'application_id' => env('GIGADRIVE_APPLICATION_ID'),

        // A deployed Function's credential knows its environment. An API key on your machine
        // does not, so a local run names the environment whose bucket it uses.
        'environment' => env('STORAGE_ENVIRONMENT'),

        // The bucket declared in gigadrive.yaml.
        'bucket' => 'files',
    ],

    // Retention choices on the upload form, in days. Each file's key records when it expires.
    'retention_days' => [1, 7, 30, 90],
    'default_retention_days' => 7,

    // The largest file the app opens an upload session for. The session declares the exact size,
    // and File Storage refuses any byte past it. The browser reads the whole file once to compute
    // its SHA-256, so keep this within what a browser tab holds in memory.
    'max_upload_bytes' => 500 * 1024 * 1024,

];
