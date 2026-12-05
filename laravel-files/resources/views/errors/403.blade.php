@extends('layout')

@section('title', 'Link expired')

@section('content')
    <section class="card narrow">
        <h1>This link has expired</h1>
        <p class="muted">The file it pointed to has reached the end of its retention, or the link is not complete. Ask the person who shared it for a new one.</p>
    </section>
@endsection
