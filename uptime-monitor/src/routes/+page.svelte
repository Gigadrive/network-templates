<script lang="ts">
  import { invalidateAll } from '$app/navigation';
  import {
    formatDay,
    formatDuration,
    formatLatency,
    formatRelative,
    formatTime,
    formatUptime,
  } from '#lib/format.ts';
  import type { DayBar, MonitorState, OverallState } from '#lib/server/status.ts';

  let { data } = $props();

  // Results arrive every five minutes; refresh quietly so an open tab stays current.
  $effect(() => {
    const timer = setInterval(() => invalidateAll(), 60_000);
    return () => clearInterval(timer);
  });

  const overallText: Record<OverallState, string> = {
    up: 'All systems operational',
    degraded: 'Degraded performance',
    partial: 'Partial outage',
    major: 'Major outage',
    pending: 'Waiting for the first checks',
    empty: 'No monitors yet',
  };

  const stateText: Record<MonitorState, string> = {
    up: 'Operational',
    degraded: 'Degraded',
    down: 'Down',
    pending: 'Not checked yet',
  };

  /** Green for a day without failures, amber for a few, red below 95%, grey without checks. */
  function tone(bar: DayBar): string {
    if (bar.checks === 0) return 'none';
    const ratio = bar.up / bar.checks;
    if (ratio >= 1) return 'up';
    return ratio >= 0.95 ? 'degraded' : 'down';
  }

  function describe(bar: DayBar): string {
    if (bar.checks === 0) return `${formatDay(bar.day)}: no data`;
    const latency = bar.avgLatencyMs === null ? '' : `, ${formatLatency(bar.avgLatencyMs)} average`;
    return `${formatDay(bar.day)}: ${formatUptime(bar.up / bar.checks)} up over ${bar.checks} checks${latency}`;
  }
</script>

<svelte:head>
  <title>{data.title}</title>
  <meta name="description" content="Live status and 90-day uptime of {data.title}." />
</svelte:head>

<header>
  <h1>{data.title}</h1>
</header>

<section class="banner card {data.overall}" aria-live="polite">
  <span class="dot" aria-hidden="true"></span>
  <div>
    <h2>{overallText[data.overall]}</h2>
    <p class="muted">
      {#if data.overall === 'empty'}
        Add the URLs to check on the <a href="/admin">admin page</a>. Checks run every 5 minutes.
      {:else if data.lastCheckedAt === null}
        The first check runs within 5 minutes of adding a monitor.
      {:else}
        Last checked {formatRelative(data.lastCheckedAt, data.now)}. Checks run every 5 minutes.
      {/if}
    </p>
  </div>
</section>

{#if data.monitors.length > 0}
  <section class="card monitors" aria-label="Monitors">
    {#each data.monitors as monitor (monitor.id)}
      <article class={monitor.state}>
        <div class="row">
          <h3>{monitor.name}</h3>
          <span class="state"><span class="dot" aria-hidden="true"></span>{stateText[monitor.state]}</span>
        </div>
        <p class="meta muted">
          {#if monitor.lastCheckedAt === null}
            Waiting for the first check
          {:else}
            {formatLatency(monitor.latencyMs)} now
            {#if monitor.uptime !== null}
              <span aria-hidden="true">·</span> {formatUptime(monitor.uptime)} uptime over 90 days
            {/if}
          {/if}
        </p>
        <ol class="bars" aria-label="Uptime per day, oldest first">
          {#each monitor.days as bar (bar.day)}
            <li class={tone(bar)} title={describe(bar)}><span class="visually-hidden">{describe(bar)}</span></li>
          {/each}
        </ol>
        <div class="axis muted" aria-hidden="true">
          <span class="from">90 days ago</span>
          <span class="from-short">30 days ago</span>
          <span>Today</span>
        </div>
      </article>
    {/each}
  </section>

  <section class="incidents">
    <h2>Recent incidents</h2>
    {#if data.incidents.length === 0}
      <p class="card empty muted">No incidents in the last 90 days.</p>
    {:else}
      <ul class="card">
        {#each data.incidents as incident (incident.id)}
          <li class:open={incident.resolvedAt === null}>
            <span class="dot {incident.resolvedAt === null ? 'down' : 'none'}" aria-hidden="true"></span>
            <div>
              <p class="title">
                <strong>{incident.monitorName}</strong>
                {#if incident.resolvedAt === null}
                  has been down for {formatDuration(data.now - incident.startedAt)}
                {:else}
                  was down for {formatDuration(incident.resolvedAt - incident.startedAt)}
                {/if}
              </p>
              <p class="muted">
                {formatTime(incident.startedAt)}
                {#if incident.lastError}<span aria-hidden="true">·</span> {incident.lastError}{/if}
                <span aria-hidden="true">·</span>
                {incident.failedChecks} failed checks
              </p>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
{/if}

<style>
  header {
    margin-bottom: 1.5rem;
  }

  h1 {
    font-size: 1.75rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }

  .banner {
    display: flex;
    gap: 1rem;
    align-items: center;
    padding: 1.4rem 1.5rem;
    margin-bottom: 1.5rem;
    border-left-width: 4px;
  }

  .banner .dot {
    width: 0.9rem;
    height: 0.9rem;
  }

  .banner h2 {
    font-size: 1.25rem;
    font-weight: 600;
  }

  .banner p {
    margin: 0.15rem 0 0;
    font-size: 0.95rem;
  }

  .banner.up {
    border-left-color: var(--up);
  }

  .banner.degraded {
    border-left-color: var(--degraded);
  }

  .banner.partial,
  .banner.major {
    border-left-color: var(--down);
  }

  .monitors article {
    padding: 1rem 1.5rem 1.1rem;
  }

  /* The time axis is the same for every monitor, so it is shown once, under the last one. */
  .monitors article:not(:last-child) .axis {
    display: none;
  }

  .monitors article + article {
    border-top: 1px solid var(--border);
  }

  .row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
  }

  h3 {
    font-size: 1.05rem;
    font-weight: 600;
  }

  .state {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 0.9rem;
    font-weight: 500;
    white-space: nowrap;
  }

  .up .state {
    color: #17784a;
  }

  .degraded .state {
    color: #9a6400;
  }

  .down .state {
    color: #b42323;
  }

  .pending .state {
    color: var(--muted);
  }

  .meta {
    margin: 0.1rem 0 0.6rem;
    font-size: 0.9rem;
  }

  .bars {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    gap: 2px;
    height: 30px;
  }

  .bars li {
    flex: 1;
    border-radius: 2px;
    background: var(--none);
  }

  .bars li.up {
    background: var(--up);
  }

  .bars li.degraded {
    background: var(--degraded);
  }

  .bars li.down {
    background: var(--down);
  }

  .bars li:hover {
    opacity: 0.7;
  }

  .axis {
    display: flex;
    justify-content: space-between;
    margin-top: 0.35rem;
    font-size: 0.8rem;
  }

  .axis .from-short {
    display: none;
  }

  .incidents {
    margin-top: 2rem;
  }

  .incidents h2 {
    font-size: 1.1rem;
    font-weight: 600;
    margin-bottom: 0.75rem;
  }

  .incidents ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }

  .incidents li {
    display: flex;
    gap: 0.85rem;
    align-items: baseline;
    padding: 0.9rem 1.5rem;
  }

  .incidents li + li {
    border-top: 1px solid var(--border);
  }

  .incidents p {
    margin: 0;
  }

  .incidents .muted {
    font-size: 0.9rem;
  }

  .empty {
    margin: 0;
    padding: 1rem 1.5rem;
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* On a phone, show the last 30 days so each bar stays wide enough to see. */
  @media (max-width: 640px) {
    .bars li:nth-child(-n + 60) {
      display: none;
    }

    .axis .from {
      display: none;
    }

    .axis .from-short {
      display: inline;
    }

    .monitors article,
    .incidents li,
    .banner {
      padding-left: 1rem;
      padding-right: 1rem;
    }
  }
</style>
