<script lang="ts">
  import { enhance } from '$app/forms';
  import { formatLatency, formatRelative, formatTime } from '#lib/format.ts';

  let { data, form } = $props();
  let busy = $state<string | null>(null);
  // What the person typed into a rejected "Add a monitor" form, so they can correct it.
  const values = $derived(
    form && 'values' in form ? (form.values as Record<'name' | 'url' | 'expectedStatus', string>) : undefined
  );

  /** Disables the form's button while it submits, then refreshes the page data. */
  function submitting(name: string) {
    return () => {
      busy = name;
      return async ({ update }: { update: () => Promise<void> }) => {
        // update() resets the form only after a success, so a rejected monitor keeps its input.
        await update();
        busy = null;
      };
    };
  }
</script>

<svelte:head>
  <title>Admin · Uptime monitor</title>
  <meta name="robots" content="noindex" />
</svelte:head>

<header>
  <div>
    <a href="/" class="back">← Status page</a>
    <h1>Admin</h1>
  </div>
  {#if data.signedIn}
    <div class="actions">
      <form method="POST" action="?/checkNow" use:enhance={submitting('checkNow')}>
        <button disabled={busy === 'checkNow'}>{busy === 'checkNow' ? 'Checking…' : 'Check now'}</button>
      </form>
      <form method="POST" action="?/signOut" use:enhance>
        <button class="secondary">Sign out</button>
      </form>
    </div>
  {/if}
</header>

{#if form?.error}
  <p class="notice error" role="alert">{form.error}</p>
{:else if form && 'message' in form && form.message}
  <p class="notice" role="status">{form.message}</p>
{/if}

{#if !data.signedIn}
  <section class="card signin">
    {#if data.passwordConfigured}
      <h2>Sign in</h2>
      <p class="muted">Enter the admin password to add and remove monitors.</p>
      <form method="POST" action="?/signIn" use:enhance>
        <label>
          <span>Password</span>
          <input type="password" name="password" autocomplete="current-password" required />
        </label>
        <button>Sign in</button>
      </form>
    {:else}
      <h2>The admin page is locked</h2>
      <p class="muted">
        Set the <code>ADMIN_PASSWORD</code> environment variable and deploy again to manage monitors here.
      </p>
    {/if}
  </section>
{:else}
  <p class="muted intro">
    {#if data.deployed}
      The <code>every-5-minutes</code> schedule on the <code>checks</code> queue runs every check. <strong>Check now</strong> sends
      one more run to the same queue.
    {:else}
      Running locally there is no queue, so nothing is checked on a schedule. <strong>Check now</strong> runs the checks
      in the request.
    {/if}
  </p>

  <section class="card add">
    <h2>Add a monitor</h2>
    <form method="POST" action="?/add" use:enhance={submitting('add')}>
      <label class="name">
        <span>Name</span>
        <input name="name" maxlength="60" placeholder="API" required value={values?.name ?? ''} />
      </label>
      <label class="url">
        <span>URL</span>
        <input
          name="url"
          type="url"
          placeholder="https://api.example.com/health"
          required
          value={values?.url ?? ''}
        />
      </label>
      <label class="status">
        <span>Expected status</span>
        <input
          name="expectedStatus"
          type="number"
          min="100"
          max="599"
          value={values?.expectedStatus ?? '200'}
        />
      </label>
      <button disabled={busy === 'add'}>Add</button>
    </form>
    <p class="muted hint">
      Each check sends a GET request, follows redirects and waits up to 10 seconds. Up to {data.maxMonitors} monitors.
    </p>
  </section>

  <section>
    <h2>Monitors</h2>
    {#if data.monitors.length === 0}
      <p class="card empty muted">Nothing is monitored yet. Add a URL above.</p>
    {:else}
      <div class="card table">
        <table>
          <thead>
            <tr><th>Name</th><th>URL</th><th>Expects</th><th>Last check</th><th></th></tr>
          </thead>
          <tbody>
            {#each data.monitors as monitor (monitor.id)}
              <tr>
                <td>{monitor.name}</td>
                <td class="url"><a href={monitor.url} rel="noreferrer" target="_blank">{monitor.url}</a></td>
                <td>{monitor.expectedStatus}</td>
                <td>
                  {#if monitor.lastCheckedAt === null}
                    <span class="muted">Not checked yet</span>
                  {:else}
                    <span class="dot {monitor.lastOk ? 'up' : 'down'}" aria-hidden="true"></span>
                    {monitor.lastOk ? formatLatency(monitor.lastLatencyMs) : (monitor.lastError ?? 'Failed')}
                    <span class="muted">· {formatRelative(monitor.lastCheckedAt)}</span>
                  {/if}
                </td>
                <td class="remove">
                  <form
                    method="POST"
                    action="?/remove"
                    use:enhance={({ cancel }) => {
                      if (!confirm(`Remove ${monitor.name} and its history?`)) cancel();
                    }}
                  >
                    <input type="hidden" name="id" value={monitor.id} />
                    <button class="secondary">Remove</button>
                  </form>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  <section>
    <h2>Recent checks</h2>
    {#if data.checks.length === 0}
      <p class="card empty muted">No checks recorded yet.</p>
    {:else}
      <div class="card table">
        <table>
          <thead>
            <tr><th>Time</th><th>Monitor</th><th>Result</th><th>Status</th><th>Latency</th></tr>
          </thead>
          <tbody>
            {#each data.checks as check (check.id)}
              <tr>
                <td class="nowrap">{formatTime(check.checkedAt)}</td>
                <td>{check.monitorName}</td>
                <td>
                  <span class="dot {check.ok ? 'up' : 'down'}" aria-hidden="true"></span>
                  {check.ok ? 'OK' : (check.error ?? 'Failed')}
                </td>
                <td>{check.statusCode ?? '–'}</td>
                <td class="nowrap">{check.latencyMs === null ? '–' : formatLatency(check.latencyMs)}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
{/if}

<style>
  header {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 1rem;
    margin-bottom: 1.5rem;
  }

  .back {
    font-size: 0.9rem;
    text-decoration: none;
  }

  h1 {
    font-size: 1.75rem;
    font-weight: 650;
    margin-top: 0.35rem;
  }

  h2 {
    font-size: 1.1rem;
    font-weight: 600;
    margin-bottom: 0.75rem;
  }

  section {
    margin-bottom: 2rem;
  }

  .actions {
    display: flex;
    gap: 0.5rem;
  }

  .intro {
    margin: 0 0 1.5rem;
  }

  code {
    font-size: 0.9em;
    background: #eceef2;
    padding: 0.1em 0.35em;
    border-radius: 4px;
  }

  .notice {
    padding: 0.75rem 1rem;
    border-radius: 8px;
    background: #e8eefb;
    border: 1px solid #c9d6f3;
    margin: 0 0 1.5rem;
  }

  .notice.error {
    background: #fdecec;
    border-color: #f4c6c6;
    color: #8f1d1d;
  }

  .signin {
    max-width: 420px;
    padding: 1.5rem;
  }

  .signin form {
    display: grid;
    gap: 1rem;
    margin-top: 1rem;
  }

  label span {
    display: block;
    font-size: 0.875rem;
    font-weight: 500;
    margin-bottom: 0.3rem;
  }

  .add {
    padding: 1.5rem;
  }

  .add form {
    display: grid;
    grid-template-columns: 1fr 2fr 8rem auto;
    gap: 0.75rem;
    align-items: end;
  }

  .hint {
    margin: 0.75rem 0 0;
    font-size: 0.875rem;
  }

  .empty {
    margin: 0;
    padding: 1rem 1.5rem;
  }

  .table {
    overflow-x: auto;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.925rem;
  }

  th,
  td {
    text-align: left;
    padding: 0.7rem 1rem;
    vertical-align: middle;
  }

  th {
    font-weight: 500;
    color: var(--muted);
    font-size: 0.85rem;
    border-bottom: 1px solid var(--border);
  }

  tbody tr + tr td {
    border-top: 1px solid var(--border);
  }

  td.url {
    max-width: 18rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  td.remove {
    text-align: right;
  }

  td.remove button {
    padding: 0.3rem 0.7rem;
    font-size: 0.875rem;
  }

  .nowrap {
    white-space: nowrap;
  }

  @media (max-width: 720px) {
    header {
      flex-direction: column;
      align-items: flex-start;
    }

    .add form {
      grid-template-columns: 1fr;
    }
  }
</style>
