import { CANONICAL_COLUMNS } from '../csv/rules.js';
import { isActive, type Job, type JobState, jobState } from '../jobs/jobs.store.js';
import { formatBytes, formatDate, formatDuration, formatNumber, html, layout } from './html.js';

const STATUS_LABELS: Record<JobState, string> = {
  uploading: 'Waiting for upload',
  expired: 'Upload expired',
  queued: 'Queued',
  processing: 'Processing',
  saving: 'Saving results',
  done: 'Done',
  failed: 'Failed',
};

const DELIMITER_NAMES: Record<string, string> = { ',': 'comma', ';': 'semicolon', '\t': 'tab', '|': 'pipe' };

const percent = (job: Job) => (job.size > 0 ? Math.min(100, Math.round((job.bytesRead / job.size) * 100)) : 0);

function status(job: Job) {
  const state = jobState(job);
  return html`<span class="status status-${state}" data-field="status">${STATUS_LABELS[state]}</span>`;
}

function progressBar(job: Job) {
  return html`<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(job)}">
    <span data-field="bar" style="width: ${percent(job)}%"></span>
  </div>`;
}

export function signInPage(options: { error?: string; configured: boolean }): string {
  return layout(
    'Sign in · CSV import',
    html`<section class="card narrow">
      <h1>Sign in</h1>
      ${options.configured
        ? html`<p class="muted">Enter the password set in <code>ADMIN_PASSWORD</code>.</p>
            <form method="post" action="/sign-in" class="stack">
              <label>Password <input type="password" name="password" autocomplete="current-password" required autofocus /></label>
              ${options.error ? html`<p class="error">${options.error}</p>` : null}
              <button type="submit">Sign in</button>
            </form>`
        : html`<p class="error">
            This app has no password yet. Set <code>ADMIN_PASSWORD</code> for this environment and deploy again.
          </p>`}
    </section>`
  );
}

export function homePage(jobs: Job[], maxUploadBytes: number): string {
  const rows = jobs.map(
    (job) => html`<tr data-job="${job.id}" data-status="${jobState(job)}">
      <td>
        <a class="file" href="/jobs/${job.id}">${job.fileName}</a>
        <div class="muted small">${formatBytes(job.size)}</div>
      </td>
      <td>
        ${status(job)}
        ${job.status === 'processing' || job.status === 'saving'
          ? html`<div class="inline-progress">${progressBar(job)}<span class="small muted" data-field="percent">${percent(job)}%</span></div>`
          : null}
      </td>
      <td class="num" data-field="rowsRead">${formatNumber(job.rowsRead)}</td>
      <td class="num" data-field="rowsValid">${formatNumber(job.rowsValid)}</td>
      <td class="num" data-field="rowsInvalid">${formatNumber(job.rowsInvalid)}</td>
      <td class="num" data-field="rowsDuplicate">${formatNumber(job.rowsDuplicate)}</td>
      <td class="muted small">${formatDate(job.createdAt)}</td>
    </tr>`
  );

  return layout(
    'CSV import',
    html`<section class="card">
        <h1>Import a contacts CSV</h1>
        <p class="muted">
          The file goes straight to File Storage, then a background job checks every row: emails are trimmed, lowercased
          and validated, repeated emails are dropped, and phone numbers and country codes are normalised. You get a clean
          CSV and a report of every rejected row.
        </p>
        <form id="upload" class="upload" data-max-bytes="${maxUploadBytes}">
          <label class="drop">
            <input type="file" name="file" accept=".csv,.tsv,.txt,text/csv" required />
            <span>Choose a CSV file, up to ${formatBytes(maxUploadBytes)}</span>
          </label>
          <button type="submit">Upload and import</button>
        </form>
        <div id="upload-progress" class="upload-progress" hidden>
          <div class="bar"><span style="width: 0%"></span></div>
          <p class="small muted" data-upload-label>Starting</p>
        </div>
        <p id="upload-error" class="error" hidden></p>
        <details class="columns">
          <summary>Which columns does it understand?</summary>
          <p class="small muted">
            Only an email column is required. Headers are matched loosely, so <code>E-mail</code>,
            <code>First Name</code> or <code>Surname</code> work too. Any other column is kept, trimmed, after these:
            ${CANONICAL_COLUMNS.map((column, index) => html`${index > 0 ? ', ' : ''}<code>${column}</code>`)}.
            Commas, semicolons, tabs and pipes are recognised as separators.
          </p>
        </details>
      </section>

      <section>
        <h2>Jobs</h2>
        ${jobs.length === 0
          ? html`<div class="card empty">
              <p>No imports yet.</p>
              <p class="muted small">Upload a CSV above and its job shows up here while it runs.</p>
            </div>`
          : html`<div class="card flush">
              <table>
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Status</th>
                    <th class="num">Rows</th>
                    <th class="num">Clean</th>
                    <th class="num">Rejected</th>
                    <th class="num">Duplicates</th>
                    <th>Uploaded</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows}
                </tbody>
              </table>
            </div>`}
      </section>`,
    { signedIn: true }
  );
}

export function jobPage(job: Job): string {
  const problems = Object.entries(job.problems).sort((a, b) => b[1] - a[1]);
  const finishedIn =
    job.startedAt && job.finishedAt && job.status === 'done' ? formatDuration(job.finishedAt - job.startedAt) : null;

  return layout(
    `${job.fileName} · CSV import`,
    html`<p class="back"><a href="/">All jobs</a></p>
      <section class="card" data-job="${job.id}" data-status="${jobState(job)}">
        <div class="title-row">
          <div>
            <h1>${job.fileName}</h1>
            <p class="muted">
              ${formatBytes(job.size)} · uploaded ${formatDate(job.createdAt)}
              ${job.delimiter ? html` · ${DELIMITER_NAMES[job.delimiter] ?? job.delimiter} separated` : null}
            </p>
          </div>
          ${status(job)}
        </div>

        ${isActive(job)
          ? html`<div class="progress">
              ${progressBar(job)}
              <p class="small muted">
                <span data-field="bytesRead">${formatBytes(job.bytesRead)}</span> of ${formatBytes(job.size)} read
                ${job.status === 'queued' ? ' · waiting for a free worker' : null}
                ${job.attempt > 1 ? html` · attempt ${job.attempt}` : null}
              </p>
            </div>`
          : null}
        ${jobState(job) === 'expired' && job.uploadExpiresAt
          ? html`<p class="error">
              The upload did not finish before its upload session expired at ${formatDate(job.uploadExpiresAt)}. Delete this
              job and upload the file again.
            </p>`
          : null}
        ${job.error
          ? html`<p class="error">${job.error}${job.status !== 'failed' ? ' The queue is retrying.' : null}</p>`
          : null}

        <div class="stats">
          <div><span class="label">Rows read</span><strong data-field="rowsRead">${formatNumber(job.rowsRead)}</strong></div>
          <div><span class="label">Clean rows</span><strong class="ok" data-field="rowsValid">${formatNumber(job.rowsValid)}</strong></div>
          <div><span class="label">Rejected</span><strong class="bad" data-field="rowsInvalid">${formatNumber(job.rowsInvalid)}</strong></div>
          <div><span class="label">Duplicates</span><strong class="warn" data-field="rowsDuplicate">${formatNumber(job.rowsDuplicate)}</strong></div>
        </div>

        ${job.status === 'done'
          ? html`<div class="downloads">
              <a class="button" href="/jobs/${job.id}/download/cleaned">Download clean CSV <span>${formatBytes(job.cleanedSize ?? 0)}</span></a>
              <a class="button secondary" href="/jobs/${job.id}/download/errors">Download error report <span>${formatBytes(job.errorsSize ?? 0)}</span></a>
              <a class="button ghost" href="/jobs/${job.id}/download/original">Original file</a>
            </div>
            ${finishedIn ? html`<p class="small muted">Processed in ${finishedIn}.</p>` : null}`
          : null}
      </section>

      ${job.status === 'done'
        ? html`<div class="grid">
            <section class="card">
              <h2>Problems found</h2>
              ${problems.length === 0
                ? html`<p class="muted">Every row passed.</p>`
                : html`<table>
                    <tbody>
                      ${problems.map(([problem, count]) => html`<tr><td>${problem}</td><td class="num">${formatNumber(count)}</td></tr>`)}
                    </tbody>
                  </table>
                  <p class="small muted">A row with two problems counts for both. The error report lists each row with its line number.</p>`}
            </section>
            <section class="card">
              <h2>Columns</h2>
              <table>
                <thead><tr><th>In the upload</th><th>In the clean file</th></tr></thead>
                <tbody>
                  ${job.columns.map(
                    (column) => html`<tr>
                      <td>${column.input}</td>
                      <td><code>${column.output}</code>${column.checked ? null : html` <span class="muted small">kept as is</span>`}</td>
                    </tr>`
                  )}
                </tbody>
              </table>
            </section>
          </div>`
        : null}

      <form method="post" action="/jobs/${job.id}/delete" class="danger-zone">
        <button class="link danger" type="submit">${isActive(job) ? 'Stop and delete this job' : 'Delete this job and its files'}</button>
      </form>`,
    { signedIn: true }
  );
}

export function notFoundPage(message: string, signedIn: boolean): string {
  return layout(
    'Not found · CSV import',
    html`<section class="card empty">
      <h1>Not found</h1>
      <p class="muted">${message}</p>
      <p><a href="/">Back to all jobs</a></p>
    </section>`,
    { signedIn }
  );
}
