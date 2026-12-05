import { blob, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// ---------------------------------------------------------------------------------------------
// The app's own tables.
// ---------------------------------------------------------------------------------------------

/** One research question and, once the workflow finishes, its report. */
export const research = sqliteTable(
  'research',
  {
    id: text('id').primaryKey(),
    question: text('question').notNull(),
    /** queued, running, done or failed. */
    status: text('status').notNull().default('queued'),
    /** The Workflow SDK run that does the work. */
    runId: text('run_id'),
    /** The finished report, in Markdown. */
    report: text('report'),
    /** JSON array of { title, url } the report cites. */
    sources: text('sources'),
    error: text('error'),
    /** Tokens the AI Gateway billed for this question so far. */
    tokensUsed: integer('tokens_used').notNull().default(0),
    /** Tokens reserved against the daily allowance when the question was accepted. */
    tokensReserved: integer('tokens_reserved').notNull().default(0),
    /** microVM with internet access for search and fetch. */
    webVmId: text('web_vm_id'),
    /** microVM with no network for Python. */
    pythonVmId: text('python_vm_id'),
    createdAt: integer('created_at').notNull(),
    finishedAt: integer('finished_at'),
  },
  (table) => [index('research_created_at').on(table.createdAt)]
);

/** Questions and tokens per UTC day, for the spending cap. */
export const dailyUsage = sqliteTable('daily_usage', {
  day: text('day').primaryKey(),
  runs: integer('runs').notNull().default(0),
  tokens: integer('tokens').notNull().default(0),
});

// ---------------------------------------------------------------------------------------------
// The Workflow SDK's storage and streams (see src/world). Each row keeps the entity as encoded
// JSON in `doc`; the other columns exist to look rows up and to order them.
// ---------------------------------------------------------------------------------------------

export const wfRuns = sqliteTable(
  'wf_runs',
  {
    runId: text('run_id').primaryKey(),
    workflowName: text('workflow_name').notNull(),
    status: text('status').notNull(),
    createdAt: integer('created_at').notNull(),
    doc: text('doc').notNull(),
  },
  (table) => [index('wf_runs_created_at').on(table.createdAt, table.runId)]
);

/** The append-only event log. `seq` is the event's 1-based position in its run. */
export const wfEvents = sqliteTable(
  'wf_events',
  {
    runId: text('run_id').notNull(),
    seq: integer('seq').notNull(),
    eventType: text('event_type').notNull(),
    correlationId: text('correlation_id'),
    doc: text('doc').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.runId, table.seq] }),
    index('wf_events_correlation').on(table.runId, table.correlationId, table.seq),
  ]
);

export const wfSteps = sqliteTable(
  'wf_steps',
  {
    runId: text('run_id').notNull(),
    stepId: text('step_id').notNull(),
    createdAt: integer('created_at').notNull(),
    doc: text('doc').notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.stepId] })]
);

export const wfWaits = sqliteTable(
  'wf_waits',
  {
    runId: text('run_id').notNull(),
    correlationId: text('correlation_id').notNull(),
    doc: text('doc').notNull(),
  },
  (table) => [primaryKey({ columns: [table.runId, table.correlationId] })]
);

/** Live hooks, plus hooks whose token is still retained after their run ended. */
export const wfHooks = sqliteTable(
  'wf_hooks',
  {
    hookId: text('hook_id').primaryKey(),
    runId: text('run_id').notNull(),
    token: text('token').notNull(),
    createdAt: integer('created_at').notNull(),
    doc: text('doc').notNull(),
  },
  (table) => [uniqueIndex('wf_hooks_token').on(table.token), index('wf_hooks_run').on(table.runId)]
);

/** Run streams. A row with `eof = 1` after the last chunk marks the end of a stream. */
export const wfStreamChunks = sqliteTable(
  'wf_stream_chunks',
  {
    runId: text('run_id').notNull(),
    name: text('name').notNull(),
    idx: integer('idx').notNull(),
    data: blob('data', { mode: 'buffer' }),
    eof: integer('eof').notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.runId, table.name, table.idx] })]
);
