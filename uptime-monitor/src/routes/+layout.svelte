<script lang="ts">
  let { children } = $props();
</script>

<div class="page">
  {@render children()}

  <footer>
    <a href="https://gigadrive.de/network/templates/uptime-monitor">A Gigadrive Network template</a>
    <span aria-hidden="true">·</span>
    <a href="/admin">Admin</a>
  </footer>
</div>

<style>
  :global {
    :root {
      --bg: #f5f6f8;
      --surface: #ffffff;
      --border: #e3e6eb;
      --text: #1b2230;
      --muted: #5f6878;
      --accent: #2b59c3;
      --accent-hover: #234aa5;
      --up: #22a55b;
      --degraded: #e0a020;
      --down: #dc3b3b;
      --none: #dde1e7;
      --radius: 12px;
      color-scheme: light;
    }

    *,
    *::before,
    *::after {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font:
        16px/1.5 system-ui,
        -apple-system,
        'Segoe UI',
        Roboto,
        sans-serif;
      -webkit-font-smoothing: antialiased;
    }

    h1,
    h2,
    h3 {
      margin: 0;
      line-height: 1.25;
    }

    a {
      color: var(--accent);
    }

    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
    }

    .muted {
      color: var(--muted);
    }

    button,
    input {
      font: inherit;
    }

    button {
      cursor: pointer;
      border: 1px solid transparent;
      border-radius: 8px;
      padding: 0.55rem 1rem;
      background: var(--accent);
      color: #fff;
      font-weight: 500;
    }

    button:hover {
      background: var(--accent-hover);
    }

    button.secondary {
      background: var(--surface);
      color: var(--text);
      border-color: var(--border);
    }

    button.secondary:hover {
      background: var(--bg);
    }

    button:disabled {
      opacity: 0.6;
      cursor: progress;
    }

    input {
      width: 100%;
      padding: 0.55rem 0.75rem;
      border: 1px solid var(--border);
      border-radius: 8px;
      background: var(--surface);
      color: var(--text);
    }

    input:focus-visible,
    button:focus-visible,
    a:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }

    .dot {
      display: inline-block;
      width: 0.65rem;
      height: 0.65rem;
      border-radius: 50%;
      flex: none;
      background: var(--none);
    }

    .up .dot,
    .dot.up {
      background: var(--up);
    }

    .degraded .dot,
    .dot.degraded {
      background: var(--degraded);
    }

    .down .dot,
    .dot.down,
    .partial .dot,
    .major .dot {
      background: var(--down);
    }
  }

  .page {
    max-width: 920px;
    margin: 0 auto;
    padding: 2.5rem 1.5rem 2rem;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  footer {
    margin-top: auto;
    padding-top: 3rem;
    font-size: 0.875rem;
    color: var(--muted);
    display: flex;
    gap: 0.5rem;
    justify-content: center;
  }

  footer a {
    color: var(--muted);
  }
</style>
