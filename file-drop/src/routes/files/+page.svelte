<script lang="ts">
  import { enhance } from '$app/forms';
  import { formatBytes, formatDate, formatRelative } from '#lib/format.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let copiedId = $state<string | null>(null);

  const linkFor = (id: string) => `${data.origin}/d/${id}`;

  async function copy(id: string) {
    await navigator.clipboard.writeText(linkFor(id));
    copiedId = id;
    setTimeout(() => (copiedId = null), 2000);
  }
</script>

<svelte:head>
  <title>Files · File drop</title>
</svelte:head>

<div class="heading">
  <div>
    <h1>Files</h1>
    <p class="muted">Every file you shared. A link stops working when it expires or when you move its file to the trash.</p>
  </div>
  <a class="button" href="/">Send a file</a>
</div>

{#if form?.message}
  <p class="notice" class:error={form?.error}>{form.message}</p>
{/if}

<section class="card list">
  {#if data.live.length === 0}
    <div class="empty">
      <p>No files yet.</p>
      <p class="muted">Files you upload show up here with their link, expiry and download count.</p>
    </div>
  {:else}
    <div class="row head" aria-hidden="true">
      <span>File</span>
      <span>Link</span>
      <span class="num">Downloads</span>
      <span></span>
    </div>
    {#each data.live as share (share.id)}
      {@const expired = share.expiresAt !== null && share.expiresAt <= data.now}
      <div class="row">
        <div class="file">
          <span class="name">{share.fileName}</span>
          <span class="muted small">{formatBytes(share.size)} · uploaded {formatRelative(share.createdAt, data.now)}</span>
        </div>
        <div class="status">
          {#if expired}
            <span class="badge off">Expired</span>
            <span class="muted small">{formatRelative(share.expiresAt ?? 0, data.now)}</span>
          {:else}
            <span class="badge on">Active</span>
            <span class="muted small" title={formatDate(share.expiresAt ?? 0)}>expires {formatRelative(share.expiresAt ?? 0, data.now)}</span>
          {/if}
        </div>
        <div class="num">
          <span>{share.downloadCount}</span>
          {#if share.lastDownloadedAt}
            <span class="muted small">last {formatRelative(share.lastDownloadedAt, data.now)}</span>
          {/if}
        </div>
        <div class="actions">
          {#if !expired}
            <button onclick={() => copy(share.id)}>{copiedId === share.id ? 'Copied' : 'Copy link'}</button>
            <form method="POST" action="?/expire" use:enhance>
              <input type="hidden" name="id" value={share.id} />
              <button>Stop sharing</button>
            </form>
          {/if}
          <form method="POST" action="?/trash" use:enhance>
            <input type="hidden" name="id" value={share.id} />
            <button class="danger">Trash</button>
          </form>
        </div>
      </div>
    {/each}
  {/if}
</section>

{#if data.trashed.length > 0}
  <section class="trash">
    <h2>Trash</h2>
    <p class="muted small">File Storage keeps trashed files for 30 days, then deletes them for good. A restored file's link works again until its original expiry.</p>
    <div class="card list">
      {#each data.trashed as share (share.id)}
        <div class="row">
          <div class="file">
            <span class="name">{share.fileName}</span>
            <span class="muted small">{formatBytes(share.size)} · trashed {formatRelative(share.trashedAt ?? 0, data.now)}</span>
          </div>
          <div class="status">
            <span class="badge off">In trash</span>
          </div>
          <div class="num"><span>{share.downloadCount}</span></div>
          <div class="actions">
            <form method="POST" action="?/restore" use:enhance>
              <input type="hidden" name="id" value={share.id} />
              <button>Restore</button>
            </form>
          </div>
        </div>
      {/each}
    </div>
  </section>
{/if}

<style>
  .heading {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 1rem;
    margin: 1rem 0 1.5rem;
  }

  .heading p {
    margin-top: 0.35rem;
  }

  .notice {
    margin-bottom: 1rem;
  }

  .list {
    padding: 0.25rem 0;
  }

  .row {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1.2fr) 9rem 16.5rem;
    gap: 1rem;
    align-items: center;
    padding: 0.95rem 1.5rem;
    border-top: 1px solid var(--border);
  }

  .row:first-child {
    border-top: 0;
  }

  .head {
    font-size: 0.8125rem;
    color: var(--muted);
    padding-top: 0.75rem;
    padding-bottom: 0.6rem;
  }

  .file,
  .status,
  .num {
    display: grid;
    gap: 0.1rem;
    min-width: 0;
  }

  .name {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .small {
    font-size: 0.8125rem;
  }

  .status {
    justify-items: start;
  }

  .num {
    text-align: right;
    white-space: nowrap;
  }

  .badge {
    font-size: 0.75rem;
    font-weight: 500;
    padding: 0.1rem 0.5rem;
    border-radius: 999px;
  }

  .badge.on {
    background: #e6f4ec;
    color: var(--success);
  }

  .badge.off {
    background: #eef0f3;
    color: var(--muted);
  }

  .actions {
    display: flex;
    gap: 0.4rem;
    justify-content: flex-end;
  }

  .actions button {
    padding: 0.35rem 0.7rem;
    font-size: 0.875rem;
  }

  .empty {
    padding: 2.5rem 1.5rem;
    text-align: center;
    display: grid;
    gap: 0.35rem;
  }

  .trash {
    margin-top: 2.25rem;
    display: grid;
    gap: 0.6rem;
  }

  @media (max-width: 760px) {
    .row {
      grid-template-columns: 1fr auto;
    }

    .head {
      display: none;
    }

    .actions {
      grid-column: 1 / -1;
      justify-content: flex-start;
    }
  }
</style>
