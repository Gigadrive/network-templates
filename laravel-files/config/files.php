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
    // and File Storage refuses any byte past it. A session lasts 15 minutes, so 200 MB needs an
    // upload speed of about 2 Mbit/s; the browser also reads the whole file into memory once to
    // compute its SHA-256. Raise it only as far as your uploaders' connections allow.
    'max_upload_bytes' => 200 * 1024 * 1024,

    // The address share links start with, such as https://files.example.com. Unset, a link starts
    // with the address the page was opened on, which on a deployment's own hostname lasts only as
    // long as that deployment.
    'share_base_url' => rtrim((string) env('SHARE_BASE_URL'), '/'),

];
