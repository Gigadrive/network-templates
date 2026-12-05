<?php

// Laravel merges this file with its own defaults, so only the disk this app adds is listed here.

return [

    'disks' => [

        // The `files` bucket from gigadrive.yaml, reached through File Storage's S3-compatible API.
        // https://docs.gigadrive.de/network/file-storage/s3-compatible-api
        'files' => [
            'driver' => 's3',
            'endpoint' => 'https://s3.gigadrive.network',
            'region' => 'us-east-1',
            'use_path_style_endpoint' => true,

            // An S3 credential for this environment, created after the first deploy.
            'key' => env('AWS_ACCESS_KEY_ID'),
            'secret' => env('AWS_SECRET_ACCESS_KEY'),

            // S3 clients address a bucket by its slug, which the platform passes to every Function.
            'bucket' => env('GIGADRIVE_STORAGE_FILES_SLUG'),

            'throw' => true,
            'report' => false,
        ],

    ],

];
