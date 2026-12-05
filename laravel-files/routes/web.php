<?php

use App\Http\Controllers\CleanupController;
use App\Http\Controllers\FileController;
use App\Http\Controllers\SessionController;
use Illuminate\Support\Facades\Route;

$file = ['stamp' => '\d{8}T\d{4}Z', 'id' => '[a-z0-9]{12}', 'name' => '[A-Za-z0-9._-]{1,120}'];

Route::get('/login', [SessionController::class, 'create'])->name('login');
Route::post('/login', [SessionController::class, 'store']);
Route::post('/logout', [SessionController::class, 'destroy'])->name('logout');

Route::middleware('password')->group(function () use ($file) {
    Route::get('/', [FileController::class, 'index'])->name('files.index');
    Route::post('/uploads', [FileController::class, 'createUpload'])->name('uploads.create');
    Route::delete('/files/{stamp}/{id}/{name}', [FileController::class, 'destroy'])->where($file)->name('files.destroy');
});

// Share links: open to anyone with a valid signature, until the file's retention ends. The
// signature leaves out the host, so a link works on any address of this environment.
Route::get('/f/{stamp}/{id}/{name}', [FileController::class, 'download'])
    ->where($file)
    ->middleware('signed:relative')
    ->name('files.download');

// The cleanup queue's push consumer. Exempt from CSRF in bootstrap/app.php; it checks the queue
// signature instead.
Route::post('/queues/cleanup', CleanupController::class);
