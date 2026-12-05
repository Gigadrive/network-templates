<?php

return [

    // The password for uploading, listing and deleting files. Without it nobody can sign in.
    'password' => env('FILES_PASSWORD'),

    // The secret that signs this environment's queue deliveries, injected by the platform.
    'queue_signing_secret' => env('GIGADRIVE_QUEUE_SIGNING_SECRET'),

    // Retention choices on the upload form, in days. Each file's key records when it expires.
    'retention_days' => [1, 7, 30, 90],
    'default_retention_days' => 7,

    // The largest file the app hands out an upload URL for. The browser sends the bytes to File
    // Storage directly, so this is not bound by the Function's 6 MB request limit.
    'max_upload_bytes' => 500 * 1024 * 1024,

];
