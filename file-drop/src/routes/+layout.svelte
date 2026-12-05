<script lang="ts">
  import '../app.css';
  import { page } from '$app/state';
  import type { LayoutProps } from './$types';

  let { children, data }: LayoutProps = $props();
</script>

<svelte:head>
  <title>File drop</title>
</svelte:head>

<div class="shell">
  <header>
    <a class="brand" href="/">
      <svg viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="currentColor" />
        <path d="M16 8v12m-5-5 5 5 5-5M10 24h12" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
      File drop
    </a>
    {#if data.signedIn}
      <nav>
        <a href="/" aria-current={page.url.pathname === '/' ? 'page' : undefined}>Upload</a>
        <a href="/files" aria-current={page.url.pathname === '/files' ? 'page' : undefined}>Files</a>
        <form method="POST" action="/?/logout">
          <button class="link">Sign out</button>
        </form>
      </nav>
    {/if}
  </header>

  <main>
    {@render children()}
  </main>

  <footer>
    <a href="https://gigadrive.de/network/templates/file-drop">A Gigadrive Network template</a>
  </footer>
</div>

<style>
  .shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    max-width: 66rem;
    margin: 0 auto;
    padding: 0 1.5rem;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-height: 5.5rem;
  }

  .brand {
    display: inline-flex;
    align-items: center;
    gap: 0.6rem;
    font-weight: 600;
    font-size: 1.0625rem;
    color: var(--text);
    text-decoration: none;
  }

  .brand svg {
    width: 28px;
    height: 28px;
    color: var(--accent);
  }

  nav {
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }

  nav a,
  button.link {
    color: var(--muted);
    text-decoration: none;
    font-size: 0.9375rem;
    padding: 0.4rem 0.75rem;
    border-radius: 8px;
    border: 0;
    background: none;
    font-weight: 400;
  }

  nav a:hover,
  button.link:hover {
    color: var(--text);
  }

  nav a[aria-current='page'] {
    color: var(--text);
    background: var(--surface);
    box-shadow: 0 0 0 1px var(--border);
  }

  main {
    flex: 1;
    padding: 1rem 0 3rem;
  }

  footer {
    padding: 1.5rem 0 2rem;
    font-size: 0.8125rem;
    text-align: center;
  }

  footer a {
    color: var(--muted);
  }
</style>
