@extends('layout')

@section('title', 'Sign in · Files')

@section('content')
    <section class="card narrow">
        <h1>Files</h1>
        <p class="muted">Sign in to upload, list and share files.</p>

        @if (! $passwordSet)
            <div class="notice">
                Signing in is switched off until this environment has a password. Set
                <code>FILES_PASSWORD</code> as a secret variable and deploy again.
            </div>
        @endif

        <form method="post" action="{{ url('/login') }}" class="stack">
            @csrf
            <label for="password">Password</label>
            <input id="password" name="password" type="password" autocomplete="current-password" required autofocus @disabled(! $passwordSet)>
            @error('password')
                <p class="field-error">{{ $message }}</p>
            @enderror
            <button class="primary" type="submit" @disabled(! $passwordSet)>Sign in</button>
        </form>
    </section>
@endsection
