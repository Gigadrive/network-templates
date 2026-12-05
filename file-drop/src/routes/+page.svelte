<script lang="ts">
  import { enhance } from '$app/forms';
  import { DEFAULT_EXPIRY_SECONDS, EXPIRY_OPTIONS } from '#lib/expiry.ts';
  import { formatBytes, formatDate } from '#lib/format.ts';
  import { uploadFile, type UploadResult, type UploadStage } from '#lib/upload.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();

  let file = $state<File | null>(null);
  let expiresInSeconds = $state(DEFAULT_EXPIRY_SECONDS);
  let stage = $state<UploadStage | null>(null);
  let sent = $state(0);
  let result = $state<UploadResult | null>(null);
  let problem = $state<string | null>(null);
  let dragging = $state(false);
  let copied = $state(false);
  let controller: AbortController | null = null;
  let input = $state<HTMLInputElement>();

  const percent = $derived(file && file.size > 0 ? Math.round((sent / file.size) * 100) : 0);
  const stageText = $derived(
    stage === 'hashing'
      ? 'Checking the file'
      : stage === 'uploading'
        ? `Uploading, ${percent}%`
        : stage === 'confirming'
          ? 'Creating the link'
          : ''
  );

  function choose(chosen: File | undefined) {
    problem = null;
    result = null;
    if (!chosen) return;
    if (chosen.size === 0) {
      problem = 'That file is empty.';
      return;
    }
    if (chosen.size > data.maxUploadBytes) {
      problem = `${chosen.name} is ${formatBytes(chosen.size)}. Files can be at most ${formatBytes(data.maxUploadBytes)}.`;
      return;
    }
    file = chosen;
  }

  async function start() {
    if (!file) return;
    problem = null;
    sent = 0;
    controller = new AbortController();
    try {
      result = await uploadFile(file, expiresInSeconds, {
        onStage: (next) => (stage = next),
        onProgress: (bytes) => (sent = bytes),
        signal: controller.signal,
      });
    } catch (error) {
      problem =
        error instanceof DOMException && error.name === 'AbortError'
          ? 'Upload cancelled.'
          : error instanceof Error
            ? error.message
            : 'The upload failed.';
    } finally {
      stage = null;
      controller = null;
    }
  }

  function reset() {
    file = null;
    result = null;
    problem = null;
    copied = false;
    if (input) input.value = '';
  }

  async function copy(link: string) {
    await navigator.clipboard.writeText(link);
    copied = true;
    setTimeout(() => (copied = false), 2000);
  }
</script>

{#if !data.signedIn}
  <section class="card narrow">
    <h1>Private file drop</h1>
    {#if data.passwordConfigured}
      <p class="muted">Sign in to upload files and manage your share links. Anyone with a link can download its file until it expires.</p>
      <form method="POST" action="?/login" use:enhance>
        <label for="password">Password</label>
        <input id="password" name="password" type="password" autocomplete="current-password" required />
        {#if form?.message}<p class="notice error">{form.message}</p>{/if}
        <button class="primary">Sign in</button>
      </form>
    {:else}
      <p class="muted">Uploads are locked until this app has a password, so a fresh deployment is never an open file host.</p>
      <div class="notice">
        <p>
          In the console, open this application's <strong>Settings &gt; Variables</strong>, add
          <code>UPLOAD_PASSWORD</code> to the environment this deployment runs in (Preview after
          <code>gigadrive deploy</code>) with <strong>Secret</strong> ticked, then deploy again.
        </p>
        <p class="alternative">Or with the CLI, using that environment's ID:</p>
        <code class="block">npx gigadrive@latest env set UPLOAD_PASSWORD=&lt;a long password&gt; --sensitive --env &lt;environment ID&gt;</code>
      </div>
    {/if}
  </section>
{:else}
  <section class="card narrow">
    <h1>Send a file</h1>
    <p class="muted">The file goes straight into a private bucket. You get a link that works until the time you choose.</p>

    {#if result}
      <div class="done">
        <p class="done-title">Your link is ready</p>
        <div class="link-row">
          <input readonly value={result.link} aria-label="Share link" onfocus={(event) => event.currentTarget.select()} />
          <button class="primary" onclick={() => result && copy(result.link)}>{copied ? 'Copied' : 'Copy link'}</button>
        </div>
        <p class="muted small">{file?.name} · works until {formatDate(result.expiresAt)}</p>
        <div class="row">
          <button onclick={reset}>Send another file</button>
          <a class="button" href="/files">See all files</a>
        </div>
      </div>
    {:else}
      <button
        type="button"
        class="dropzone"
        class:dragging
        disabled={stage !== null}
        onclick={() => input?.click()}
        ondragover={(event) => {
          event.preventDefault();
          dragging = true;
        }}
        ondragleave={() => (dragging = false)}
        ondrop={(event) => {
          event.preventDefault();
          dragging = false;
          choose(event.dataTransfer?.files[0]);
        }}
      >
        {#if file}
          <span class="file-name">{file.name}</span>
          <span class="muted small">{formatBytes(file.size)} · click to choose another file</span>
        {:else}
          <span class="file-name">Drop a file here or click to choose one</span>
          <span class="muted small">Up to {formatBytes(data.maxUploadBytes)}</span>
        {/if}
      </button>
      <input bind:this={input} type="file" hidden onchange={(event) => choose(event.currentTarget.files?.[0])} />

      {#if stage}
        <div class="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
          <div class="bar" style:width="{stage === 'confirming' ? 100 : percent}%"></div>
        </div>
        <div class="row between">
          <span class="muted small">{stageText}{stage === 'uploading' && file ? ` · ${formatBytes(sent)} of ${formatBytes(file.size)}` : ''}</span>
          {#if stage !== 'confirming'}<button onclick={() => controller?.abort()}>Cancel</button>{/if}
        </div>
      {:else}
        <div class="row between">
          <label class="expiry">
            Link works for
            <select bind:value={expiresInSeconds}>
              {#each EXPIRY_OPTIONS as option (option.seconds)}
                <option value={option.seconds}>{option.label}</option>
              {/each}
            </select>
          </label>
          <button class="primary" disabled={!file} onclick={start}>Upload and create link</button>
        </div>
      {/if}

      {#if problem}<p class="notice error">{problem}</p>{/if}
    {/if}
  </section>
{/if}

<style>
  .narrow {
    max-width: 36rem;
    margin: 2rem auto 0;
    display: grid;
    gap: 1.25rem;
  }

  form {
    display: grid;
    gap: 0.6rem;
  }

  form button {
    justify-self: start;
    margin-top: 0.4rem;
  }

  code {
    font-size: 0.875rem;
  }

  code.block {
    display: block;
    margin-top: 0.35rem;
    word-break: break-all;
  }

  .alternative {
    margin-top: 0.6rem;
  }

  .dropzone {
    display: grid;
    gap: 0.35rem;
    justify-items: center;
    width: 100%;
    padding: 2.5rem 1rem;
    border: 1.5px dashed #c5cbd6;
    border-radius: 12px;
    background: #fafbfc;
    white-space: normal;
    text-align: center;
  }

  .dropzone:hover:not(:disabled),
  .dropzone.dragging {
    border-color: var(--accent);
    background: var(--accent-soft);
  }

  .file-name {
    font-weight: 500;
    word-break: break-word;
  }

  .small {
    font-size: 0.875rem;
  }

  .row {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    flex-wrap: wrap;
  }

  .between {
    justify-content: space-between;
  }

  .expiry {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-weight: 400;
    font-size: 0.9375rem;
  }

  .progress {
    height: 10px;
    border-radius: 999px;
    background: #e8ebf0;
    overflow: hidden;
  }

  .bar {
    height: 100%;
    background: var(--accent);
    border-radius: 999px;
    transition: width 0.2s ease;
  }

  .done {
    display: grid;
    gap: 0.85rem;
  }

  .done-title {
    font-weight: 600;
    color: var(--success);
  }

  .link-row {
    display: flex;
    gap: 0.5rem;
  }

  .link-row input {
    flex: 1;
    min-width: 0;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.875rem;
  }
</style>
