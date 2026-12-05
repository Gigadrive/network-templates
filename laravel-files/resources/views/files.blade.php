@extends('layout')

@section('content')
    <header class="topbar">
        <div>
            <h1>Files</h1>
            <p class="muted">
                {{ count($files) }} {{ Str::plural('file', count($files)) }} · {{ \App\Files\StoredFile::humanSize($totalBytes) }}
            </p>
        </div>
        <form method="post" action="{{ route('logout') }}">
            @csrf
            <button type="submit">Sign out</button>
        </form>
    </header>

    @if (session('status'))
        <div class="notice">{{ session('status') }}</div>
    @endif
    @if (session('error'))
        <div class="notice error">{{ session('error') }}</div>
    @endif

    @if ($missing !== [])
        <section class="card">
            <h2>File Storage is not connected</h2>
            <p class="muted">A deployed Function gets these from the platform. On your machine, set them in <code>.env</code> from an API key with the storage object scopes:</p>
            <ul class="missing">
                @foreach ($missing as $name)
                    <li><code>{{ $name }}</code></li>
                @endforeach
            </ul>
        </section>
    @else
        <section class="card">
            <form id="upload" class="upload" data-endpoint="{{ route('uploads.create') }}" data-max-bytes="{{ $maxUploadBytes }}">
                <label class="dropzone" for="file-input">
                    <input id="file-input" type="file" name="files" multiple>
                    <span class="dropzone-title">Choose files or drop them here</span>
                    <span class="muted">Up to {{ \App\Files\StoredFile::humanSize($maxUploadBytes) }} each. They go straight to File Storage.</span>
                </label>
                <div class="upload-controls">
                    <label for="retention">Keep for</label>
                    <select id="retention" name="retention">
                        @foreach ($retentionDays as $days)
                            <option value="{{ $days }}" @selected($days === $defaultRetention)>{{ $days }} {{ Str::plural('day', $days) }}</option>
                        @endforeach
                    </select>
                    {{-- app.js enables it: without the script the form would only send the file name. --}}
                    <button class="primary" type="submit" disabled>Upload</button>
                </div>
                <ul class="progress" aria-live="polite"></ul>
            </form>
        </section>

        @if ($error)
            <div class="notice error">{{ $error }}</div>
        @elseif ($files === [])
            <section class="card empty">
                <h2>No files yet</h2>
                <p class="muted">Upload a file and pick how long to keep it. Every night the clean-up deletes the files whose time is up.</p>
            </section>
        @else
            <section class="card flush">
                <table class="files">
                    <thead>
                        <tr>
                            <th>Name</th>
                            <th class="num">Size</th>
                            <th>Uploaded</th>
                            <th>Deleted</th>
                            <th><span class="visually-hidden">Actions</span></th>
                        </tr>
                    </thead>
                    <tbody>
                        @foreach ($files as ['file' => $file, 'shareUrl' => $shareUrl])
                            @php($expired = $file->isExpired(now()->toImmutable()))
                            <tr>
                                <td class="name">
                                    @if ($expired)
                                        {{ $file->name }}
                                    @else
                                        <a href="{{ $shareUrl }}">{{ $file->name }}</a>
                                    @endif
                                </td>
                                <td class="num">{{ \App\Files\StoredFile::humanSize($file->size) }}</td>
                                <td class="muted" title="{{ $file->uploadedAt?->format('j M Y, H:i') }} UTC">{{ $file->uploadedAt === null ? '' : ($file->uploadedAt->diffInSeconds(now()) < 60 ? 'Just now' : $file->uploadedAt->diffForHumans()) }}</td>
                                <td title="After {{ $file->expiresAt->format('j M Y, H:i') }} UTC">
                                    @if ($expired)
                                        <span class="badge">At the next clean-up</span>
                                    @else
                                        <span class="badge {{ now()->diffInHours($file->expiresAt) < 48 ? 'soon' : '' }}">in {{ $file->expiresAt->diffForHumans(now(), ['syntax' => \Carbon\CarbonInterface::DIFF_ABSOLUTE, 'parts' => 1]) }}</span>
                                    @endif
                                </td>
                                <td>
                                    <div class="actions">
                                        @unless ($expired)
                                            <button type="button" class="copy" data-url="{{ $shareUrl }}">Copy link</button>
                                        @endunless
                                        <form method="post" action="{{ route('files.destroy', $file->routeParameters()) }}" data-confirm="Delete {{ $file->name }}?">
                                            @csrf
                                            @method('DELETE')
                                            <button type="submit" class="danger">Delete</button>
                                        </form>
                                    </div>
                                </td>
                            </tr>
                        @endforeach
                    </tbody>
                </table>
            </section>
            <p class="muted small">Share links stop working when a file's time is up. Deleted files stay in the bucket's trash for 30 days.</p>
        @endif
    @endif
@endsection

@push('scripts')
    <script src="{{ asset('app.js') }}" defer></script>
@endpush
