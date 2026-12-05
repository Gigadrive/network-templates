<!doctype html>
<html lang="en">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="csrf-token" content="{{ csrf_token() }}">
    <meta name="robots" content="noindex">
    <title>@yield('title', 'Files')</title>
    <link rel="stylesheet" href="{{ asset('app.css') }}">
</head>
<body>
    <main class="page">
        @yield('content')
    </main>
    <footer class="footer">
        <a href="https://gigadrive.de/network/templates/laravel-files">A Gigadrive Network template</a>
    </footer>
    @stack('scripts')
</body>
</html>
