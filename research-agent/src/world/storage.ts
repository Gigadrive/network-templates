/**
 * The storage half of a Workflow SDK World, on the app's SQLite database.
 *
 * Workflow state is an append-only event log. Every write is one `events.create()` call, which
 * appends the event and updates the run, step, hook or wait it touches in a single transaction,
 * so the log and the entities never disagree. This is a port of the reference implementation in
 * @workflow/world-local, minus the optional features this World does not declare (the in-band
 * writer fence, start hooks, rate limits and hook takeover). See
 * https://workflow-sdk.dev/worlds/building-a-world for the contract.
 */
import type { Client, Transaction } from '@libsql/client';
import {
  EntityConflictError,
  HookNotFoundError,
  RunExpiredError,
  RunNotSupportedError,
  TooEarlyError,
  WorkflowRunNotFoundError,
  WorkflowWorldError,
} from '@workflow/errors';
import {
  applyAttributeChanges,
  entityResolveData,
  eventIdToSlot,
  getMaxEventsForRun,
  getMaxEventsPerRun,
  isChildEntityCreationEvent,
  isHookEventRequiringExistence,
  isStepEventType,
  isTerminalRunEventType,
  isTerminalStepStatus,
  isTerminalWorkflowRunStatus,
  requiresNewerWorld,
  slotToEventId,
  SPEC_VERSION_CURRENT,
  SPEC_VERSION_MAX_SUPPORTED,
  stripEventDataRefs,
  validateAttributeChanges,
  validateUlidTimestamp,
  type AnyEventRequest,
  type CreateEventParams,
  type Event,
  type EventResult,
  type EventsResolveData,
  type Hook,
  type PaginatedResponse,
  type Step,
  type Storage,
  type Wait,
  type WorkflowRun,
} from '@workflow/world';
import { monotonicFactory } from 'ulid';

import { decode, encode } from './codec';
import { all, first, run, writeTransaction, type Executor } from './sql';

const ulid = monotonicFactory();

/** An event as it is about to be appended: everything but the id its position gives it. */
type NewEvent = Omit<Event, 'eventId'>;

type EventPage = { events: Event[]; cursor: string | null; hasMore: boolean };

function wantsData(resolveData: EventsResolveData | undefined): boolean {
  return entityResolveData(resolveData ?? 'all') !== 'none';
}

function strip(event: Event, resolveData: EventsResolveData | undefined): Event {
  const mode = resolveData ?? 'all';
  return mode === 'all' ? event : stripEventDataRefs(event, mode);
}

function filterRun(run: WorkflowRun, resolveData: EventsResolveData | undefined): WorkflowRun {
  if (wantsData(resolveData)) return run;
  const { dynamicWorkflowCode: _code, ...rest } = run;
  return { ...rest, input: undefined, output: undefined };
}

function filterStep(step: Step, resolveData: EventsResolveData | undefined): Step {
  return wantsData(resolveData) ? step : { ...step, input: undefined, output: undefined };
}

function filterHook(hook: Hook, resolveData: EventsResolveData | undefined): Hook {
  if (wantsData(resolveData)) return hook;
  const { metadata: _metadata, ...rest } = hook;
  return rest;
}

/** Runs, steps and hooks page by `(createdAt, id)`, written as `<ISO time>|<id>`. */
function entityCursor(createdAt: Date, id: string): string {
  return `${createdAt.toISOString()}|${id}`;
}

function entityCursorClause(cursor: string | undefined, direction: 'asc' | 'desc', idColumn: string) {
  if (!cursor) return null;
  const separator = cursor.lastIndexOf('|');
  const time = Date.parse(cursor.slice(0, separator));
  if (separator < 0 || Number.isNaN(time)) return null;
  const op = direction === 'asc' ? '>' : '<';
  return {
    sql: `(created_at ${op} ? OR (created_at = ? AND ${idColumn} ${op} ?))`,
    args: [time, time, cursor.slice(separator + 1)],
  };
}

/** Events page by position, written as `key:<eventId>`. */
function eventCursor(eventId: string): string {
  return `key:${eventId}`;
}

function cursorSlot(cursor: string | undefined): number | null {
  if (!cursor) return null;
  const id = cursor.startsWith('key:') ? cursor.slice(4) : cursor.slice(cursor.indexOf('|') + 1);
  return eventIdToSlot(id);
}

// --- Row access ----------------------------------------------------------------------------

async function getRun(db: Executor, runId: string): Promise<WorkflowRun | null> {
  const row = await first(db, 'SELECT doc FROM wf_runs WHERE run_id = ?', [runId]);
  return row ? decode<WorkflowRun>(row.doc) : null;
}

async function saveRun(tx: Executor, value: WorkflowRun): Promise<void> {
  await run(
    tx,
    `INSERT INTO wf_runs (run_id, workflow_name, status, created_at, doc) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (run_id) DO UPDATE SET status = excluded.status, doc = excluded.doc`,
    [value.runId, value.workflowName, value.status, value.createdAt.getTime(), encode(value)]
  );
}

async function getStep(db: Executor, runId: string, stepId: string): Promise<Step | null> {
  const row = await first(db, 'SELECT doc FROM wf_steps WHERE run_id = ? AND step_id = ?', [runId, stepId]);
  return row ? decode<Step>(row.doc) : null;
}

async function saveStep(tx: Executor, value: Step): Promise<void> {
  await run(
    tx,
    `INSERT INTO wf_steps (run_id, step_id, created_at, doc) VALUES (?, ?, ?, ?)
     ON CONFLICT (run_id, step_id) DO UPDATE SET doc = excluded.doc`,
    [value.runId, value.stepId, value.createdAt.getTime(), encode(value)]
  );
}

async function getWait(db: Executor, runId: string, correlationId: string): Promise<Wait | null> {
  const row = await first(db, 'SELECT doc FROM wf_waits WHERE run_id = ? AND correlation_id = ?', [
    runId,
    correlationId,
  ]);
  return row ? decode<Wait>(row.doc) : null;
}

async function saveWait(tx: Executor, correlationId: string, value: Wait): Promise<void> {
  await run(
    tx,
    `INSERT INTO wf_waits (run_id, correlation_id, doc) VALUES (?, ?, ?)
     ON CONFLICT (run_id, correlation_id) DO UPDATE SET doc = excluded.doc`,
    [value.runId, correlationId, encode(value)]
  );
}

async function getHook(db: Executor, hookId: string): Promise<Hook | null> {
  const row = await first(db, 'SELECT doc FROM wf_hooks WHERE hook_id = ?', [hookId]);
  return row ? decode<Hook>(row.doc) : null;
}

async function getHookByToken(db: Executor, token: string): Promise<Hook | null> {
  const row = await first(db, 'SELECT doc FROM wf_hooks WHERE token = ?', [token]);
  return row ? decode<Hook>(row.doc) : null;
}

/** A hook still counts while its run is live, or while its token is retained after the run. */
async function isHookLive(db: Executor, hook: Hook): Promise<boolean> {
  if (hook.tokenRetentionUntil && new Date(hook.tokenRetentionUntil).getTime() > Date.now()) return true;
  const owner = await getRun(db, hook.runId);
  return owner !== null && !isTerminalWorkflowRunStatus(owner.status);
}

/**
 * Appends an event at the next position of its run. The position is taken inside the write
 * transaction that commits the event, so positions are dense and never reused, which is what
 * the runtime relies on to replay a run.
 */
async function appendEvent(tx: Executor, event: NewEvent): Promise<Event> {
  const row = await first(tx, 'SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM wf_events WHERE run_id = ?', [
    event.runId,
  ]);
  const seq = Number(row?.next ?? 1);
  const stored = { ...event, eventId: slotToEventId(seq) } as Event;
  await run(
    tx,
    'INSERT INTO wf_events (run_id, seq, event_type, correlation_id, doc) VALUES (?, ?, ?, ?, ?)',
    [stored.runId, seq, stored.eventType, stored.correlationId ?? null, encode(stored)]
  );
  return stored;
}

async function listEvents(
  db: Executor,
  runId: string,
  options: { cursor?: string; limit?: number; sortOrder?: 'asc' | 'desc'; correlationId?: string }
): Promise<{ data: Event[]; cursor: string | null; hasMore: boolean }> {
  const direction = options.sortOrder ?? 'asc';
  const limit = Math.max(1, options.limit ?? getMaxEventsPerRun());
  const clauses = ['run_id = ?'];
  const args: (string | number)[] = [runId];
  if (options.correlationId !== undefined) {
    clauses.push('correlation_id = ?');
    args.push(options.correlationId);
  }
  const after = cursorSlot(options.cursor);
  if (after !== null) {
    clauses.push(direction === 'asc' ? 'seq > ?' : 'seq < ?');
    args.push(after);
  }
  const rows = await all(
    db,
    `SELECT doc FROM wf_events WHERE ${clauses.join(' AND ')} ORDER BY seq ${direction === 'asc' ? 'ASC' : 'DESC'} LIMIT ?`,
    [...args, limit + 1]
  );
  const hasMore = rows.length > limit;
  const data = (hasMore ? rows.slice(0, limit) : rows).map((row) => decode<Event>(row.doc));
  const last = data.at(-1);
  return { data, cursor: last ? eventCursor(last.eventId) : null, hasMore };
}

/** Ends a run's hooks (unless their token is retained) and its waits. */
async function releaseRunResources(tx: Executor, runId: string): Promise<void> {
  const now = Date.now();
  for (const row of await all(tx, 'SELECT doc FROM wf_hooks WHERE run_id = ?', [runId])) {
    const hook = decode<Hook>(row.doc);
    if (hook.tokenRetentionUntil && new Date(hook.tokenRetentionUntil).getTime() > now) continue;
    await run(tx, 'DELETE FROM wf_hooks WHERE hook_id = ?', [hook.hookId]);
  }
  await run(tx, 'DELETE FROM wf_waits WHERE run_id = ?', [runId]);
}

function buildRun(
  runId: string,
  data: {
    deploymentId: string;
    workflowName: string;
    input: unknown;
    executionContext?: Record<string, unknown>;
    attributes?: Record<string, string>;
    encryptionPublicKey?: unknown;
  },
  specVersion: number,
  now: Date
): WorkflowRun {
  return {
    runId,
    deploymentId: data.deploymentId,
    status: 'pending',
    workflowName: data.workflowName,
    specVersion,
    executionContext: data.executionContext,
    input: data.input,
    output: undefined,
    error: undefined,
    startedAt: undefined,
    completedAt: undefined,
    attributes: data.attributes ?? {},
    encryptionPublicKey: data.encryptionPublicKey,
    createdAt: now,
    updatedAt: now,
  } as WorkflowRun;
}

// --- events.create -------------------------------------------------------------------------

async function createEvent(
  tx: Transaction,
  runIdArg: string | null,
  data: AnyEventRequest,
  params: CreateEventParams | undefined
): Promise<EventResult> {
  const now = new Date();
  const resolveData = params?.resolveData;

  let runId: string;
  if (data.eventType === 'run_created') {
    if (runIdArg) {
      const problem = validateUlidTimestamp(runIdArg, 'wrun_');
      if (problem) throw new WorkflowWorldError(problem);
      runId = runIdArg;
    } else {
      runId = `wrun_${ulid()}`;
    }
    if ('startHook' in data.eventData && data.eventData.startHook) {
      throw new WorkflowWorldError('This World does not support start hooks', { status: 400 });
    }
  } else if (!runIdArg) {
    throw new WorkflowWorldError('runId is required for non-run_created events', { status: 400 });
  } else {
    runId = runIdArg;
  }

  const specVersion = data.specVersion ?? SPEC_VERSION_CURRENT;
  const page = async (options: { cursor?: string; limit?: number }): Promise<EventPage> => {
    const result = await listEvents(tx, runId, { ...options, sortOrder: 'asc' });
    return {
      events: result.data.map((event) => strip(event, resolveData)),
      cursor: result.cursor,
      hasMore: result.hasMore,
    };
  };

  // step_completed and step_retrying are written by a step that already ran; they skip the
  // run lookup and only need the step to be live.
  const skipsRunValidation = data.eventType === 'step_completed' || data.eventType === 'step_retrying';
  let current = data.eventType === 'run_created' || skipsRunValidation ? null : await getRun(tx, runId);

  // A run_started that carries the run's seed creates the run when its run_created was lost.
  if (data.eventType === 'run_started' && !current && data.eventData) {
    const seed = data.eventData as Parameters<typeof buildRun>[1] & { startHook?: unknown };
    if (seed.deploymentId && seed.workflowName && seed.input !== undefined) {
      if (seed.startHook) throw new WorkflowWorldError('This World does not support start hooks', { status: 400 });
      const created = buildRun(runId, seed, specVersion, now);
      await saveRun(tx, created);
      await appendEvent(tx, {
        eventType: 'run_created',
        runId,
        createdAt: now,
        specVersion,
        eventData: {
          deploymentId: seed.deploymentId,
          workflowName: seed.workflowName,
          input: seed.input,
          executionContext: seed.executionContext,
          attributes: seed.attributes,
          encryptionPublicKey: seed.encryptionPublicKey,
        },
      } as NewEvent);
      current = created;
    }
  }

  if (
    !current &&
    (data.eventType === 'run_failed' ||
      data.eventType === 'attr_set' ||
      data.eventType === 'run_started' ||
      data.eventType === 'run_cancelled')
  ) {
    throw new WorkflowRunNotFoundError(runId);
  }

  const runRow = current;
  if (runRow && requiresNewerWorld(runRow.specVersion)) {
    throw new RunNotSupportedError(runRow.specVersion ?? 0, SPEC_VERSION_MAX_SUPPORTED);
  }

  const createsChildEntity = isChildEntityCreationEvent(data);
  const lazyStepStart = createsChildEntity && data.eventType === 'step_started';

  if (runRow && isTerminalWorkflowRunStatus(runRow.status)) {
    if (data.eventType === 'run_cancelled' && runRow.status === 'cancelled') {
      const stored = await appendEvent(tx, { ...data, runId, createdAt: now, specVersion } as NewEvent);
      return { event: strip(stored, resolveData), run: runRow };
    }
    if (data.eventType === 'run_started') {
      throw new RunExpiredError(`Workflow run "${runId}" is already in terminal state "${runRow.status}"`);
    }
    if (isTerminalRunEventType(data.eventType)) {
      throw new EntityConflictError(`Cannot transition run from terminal state "${runRow.status}"`);
    }
    if (createsChildEntity) {
      throw new EntityConflictError(`Cannot create new entities on run in terminal state "${runRow.status}"`);
    }
    if (data.eventType === 'attr_set') {
      throw new EntityConflictError(`Cannot set attributes on run in terminal state "${runRow.status}"`);
    }
  }

  let validatedStep: Step | null = null;
  if (isStepEventType(data.eventType) && data.eventType !== 'step_created' && data.correlationId) {
    validatedStep = await getStep(tx, runId, data.correlationId);
    if (!validatedStep && !lazyStepStart) throw new WorkflowWorldError(`Step "${data.correlationId}" not found`);
    if (lazyStepStart && validatedStep) throw new EntityConflictError(`Step "${data.correlationId}" already created`);
    if (validatedStep) {
      if (isTerminalStepStatus(validatedStep.status)) {
        throw new EntityConflictError(`Cannot modify step in terminal state "${validatedStep.status}"`);
      }
      if (runRow && isTerminalWorkflowRunStatus(runRow.status)) {
        if (validatedStep.status !== 'running' || data.eventType === 'step_started') {
          throw new RunExpiredError(`Cannot change a step of a run in terminal state "${runRow.status}"`);
        }
      }
    }
  }

  let existingHook: Hook | null = null;
  if (isHookEventRequiringExistence(data.eventType) && data.correlationId) {
    existingHook = await getHook(tx, data.correlationId);
    if (!existingHook || existingHook.runId !== runId) throw new HookNotFoundError(data.correlationId);
    if (data.eventType === 'hook_received') {
      if (!runRow) throw new WorkflowRunNotFoundError(runId);
      if (isTerminalWorkflowRunStatus(runRow.status)) {
        throw new RunExpiredError(`Workflow run "${runId}" is already in a terminal state`);
      }
    }
  }

  let event = { ...data, runId, createdAt: now, specVersion } as NewEvent;
  // The seed a run_started carries is only for creating a lost run; it is not part of the log.
  if (event.eventType === 'run_started' && 'eventData' in event) {
    const { eventData: _seed, ...rest } = event;
    event = rest as NewEvent;
  }

  let resultRun: WorkflowRun | undefined;
  let step: Step | undefined;
  let hook: Hook | undefined;
  let wait: Wait | undefined;
  let stepCreated = false;

  switch (data.eventType) {
    case 'run_created': {
      validateAttributeChanges(
        Object.entries(data.eventData.attributes ?? {}).map(([key, value]) => ({ key, value })),
        { allowReservedAttributes: data.eventData.allowReservedAttributes === true }
      );
      if (await getRun(tx, runId)) throw new EntityConflictError(`Workflow run "${runId}" already exists`);
      resultRun = buildRun(runId, data.eventData, specVersion, now);
      await saveRun(tx, resultRun);
      break;
    }
    case 'run_started': {
      const started = runRow!;
      if (started.status === 'running') {
        // A redelivery: nothing new to record, but hand back the log so far.
        if (params?.skipPreload) return { run: started, maxEvents: getMaxEventsForRun(started) };
        return { run: started, ...(await page({ limit: getMaxEventsPerRun() })), maxEvents: getMaxEventsForRun(started) };
      }
      resultRun = {
        ...started,
        status: 'running',
        output: undefined,
        error: undefined,
        completedAt: undefined,
        startedAt: started.startedAt ?? now,
        updatedAt: now,
      } as WorkflowRun;
      await saveRun(tx, resultRun);
      break;
    }
    case 'run_completed':
    case 'run_failed':
    case 'run_cancelled': {
      const terminal = data.eventData as { output?: unknown; error?: unknown; errorCode?: string } | undefined;
      resultRun = {
        ...runRow!,
        status: data.eventType === 'run_completed' ? 'completed' : data.eventType === 'run_failed' ? 'failed' : 'cancelled',
        output: data.eventType === 'run_completed' ? terminal?.output : undefined,
        error: data.eventType === 'run_failed' ? terminal?.error : undefined,
        ...(data.eventType === 'run_failed' ? { errorCode: terminal?.errorCode } : {}),
        completedAt: now,
        updatedAt: now,
      } as WorkflowRun;
      await saveRun(tx, resultRun);
      await releaseRunResources(tx, runId);
      break;
    }
    case 'attr_set': {
      const fresh = runRow!;
      validateAttributeChanges(data.eventData.changes, {
        existingKeys: Object.keys(fresh.attributes ?? {}),
        allowReservedAttributes: data.eventData.allowReservedAttributes === true,
      });
      resultRun = {
        ...fresh,
        attributes: applyAttributeChanges(fresh.attributes, data.eventData.changes),
        updatedAt: now,
      };
      await saveRun(tx, resultRun);
      break;
    }
    case 'step_created': {
      if (await getStep(tx, runId, data.correlationId)) {
        throw new EntityConflictError(`Step "${data.correlationId}" already created`);
      }
      step = {
        runId,
        stepId: data.correlationId,
        stepName: data.eventData.stepName,
        status: 'pending',
        input: data.eventData.input,
        output: undefined,
        error: undefined,
        attempt: 0,
        startedAt: undefined,
        completedAt: undefined,
        createdAt: now,
        updatedAt: now,
        specVersion,
      } as Step;
      await saveStep(tx, step);
      break;
    }
    case 'step_started': {
      if (!validatedStep && lazyStepStart) {
        // A step that starts without a prior step_created: record both, creation first.
        const lazy = data.eventData as unknown as { stepName: string; input: unknown };
        validatedStep = {
          runId,
          stepId: data.correlationId,
          stepName: lazy.stepName,
          status: 'pending',
          input: lazy.input,
          output: undefined,
          error: undefined,
          attempt: 0,
          startedAt: undefined,
          completedAt: undefined,
          createdAt: now,
          updatedAt: now,
          specVersion,
        } as Step;
        await appendEvent(tx, {
          eventType: 'step_created',
          runId,
          createdAt: now,
          specVersion,
          correlationId: data.correlationId,
          eventData: { stepName: lazy.stepName, input: lazy.input },
        } as NewEvent);
        const { input: _input, ...rest } = lazy;
        event = { ...event, eventData: rest } as NewEvent;
        stepCreated = true;
      }
      if (validatedStep) {
        if (validatedStep.retryAfter && new Date(validatedStep.retryAfter).getTime() > Date.now()) {
          throw new TooEarlyError(`Cannot start step "${data.correlationId}" before its retry time`, {
            retryAfter: Math.ceil((new Date(validatedStep.retryAfter).getTime() - Date.now()) / 1000),
          });
        }
        step = {
          ...validatedStep,
          status: 'running',
          startedAt: validatedStep.startedAt ?? now,
          attempt: validatedStep.attempt + 1,
          retryAfter: undefined,
          updatedAt: now,
        };
        await saveStep(tx, step);
      }
      break;
    }
    case 'step_completed': {
      if (validatedStep) {
        step = { ...validatedStep, status: 'completed', output: data.eventData.result, completedAt: now, updatedAt: now };
        await saveStep(tx, step);
      }
      break;
    }
    case 'step_failed': {
      if (validatedStep) {
        step = { ...validatedStep, status: 'failed', error: data.eventData.error, completedAt: now, updatedAt: now };
        await saveStep(tx, step);
      }
      break;
    }
    case 'step_retrying': {
      if (validatedStep) {
        step = {
          ...validatedStep,
          status: 'pending',
          error: data.eventData.error,
          retryAfter: data.eventData.retryAfter,
          updatedAt: now,
        };
        await saveStep(tx, step);
      }
      break;
    }
    case 'hook_created': {
      if (!runRow) throw new WorkflowRunNotFoundError(runId);
      if (await getHook(tx, data.correlationId)) throw new EntityConflictError(`Hook "${data.correlationId}" already created`);
      const owner = await getHookByToken(tx, data.eventData.token);
      if (owner) {
        if (await isHookLive(tx, owner)) {
          // The token belongs to another live hook: record the conflict instead of the hook.
          const conflict = await appendEvent(tx, {
            eventType: 'hook_conflict',
            correlationId: data.correlationId,
            eventData: { token: data.eventData.token, conflictingRunId: owner.runId },
            runId,
            createdAt: now,
            specVersion,
          } as NewEvent);
          const delta = typeof params?.sinceCursor === 'string' ? await page({ cursor: params.sinceCursor }) : {};
          return { event: strip(conflict, resolveData), ...delta };
        }
        await run(tx, 'DELETE FROM wf_hooks WHERE hook_id = ?', [owner.hookId]);
      }
      hook = {
        runId,
        hookId: data.correlationId,
        token: data.eventData.token,
        metadata: data.eventData.metadata,
        ownerId: 'research-agent',
        projectId: 'research-agent',
        // A label only. This app creates no hooks, and one database serves one environment.
        environment: 'default',
        createdAt: now,
        specVersion,
        isWebhook: data.eventData.isWebhook ?? false,
        isSystem: data.eventData.isSystem ?? false,
        tokenRetentionUntil: data.eventData.tokenRetentionUntil,
      } as Hook;
      await run(tx, 'INSERT INTO wf_hooks (hook_id, run_id, token, created_at, doc) VALUES (?, ?, ?, ?, ?)', [
        hook.hookId,
        runId,
        hook.token,
        now.getTime(),
        encode(hook),
      ]);
      break;
    }
    case 'hook_disposed': {
      await run(tx, 'DELETE FROM wf_hooks WHERE hook_id = ?', [data.correlationId]);
      break;
    }
    case 'wait_created': {
      if (await getWait(tx, runId, data.correlationId)) {
        throw new EntityConflictError(`Wait "${data.correlationId}" already exists`);
      }
      wait = {
        waitId: `${runId}-${data.correlationId}`,
        runId,
        status: 'waiting',
        resumeAt: data.eventData.resumeAt,
        completedAt: undefined,
        createdAt: now,
        updatedAt: now,
        specVersion,
      } as Wait;
      await saveWait(tx, data.correlationId, wait);
      break;
    }
    case 'wait_completed': {
      const existing = await getWait(tx, runId, data.correlationId);
      if (!existing) throw new WorkflowWorldError(`Wait "${data.correlationId}" not found`);
      if (existing.status === 'completed') throw new EntityConflictError(`Wait "${data.correlationId}" already completed`);
      wait = { ...existing, status: 'completed', completedAt: now, updatedAt: now };
      await saveWait(tx, data.correlationId, wait);
      break;
    }
    default:
      if (data.eventType.startsWith('rate_')) {
        throw new WorkflowWorldError('This World does not support rate limits', { status: 400 });
      }
      break;
  }

  const stored = await appendEvent(tx, event);

  let delta: EventPage | undefined;
  if (data.eventType === 'run_started' && resultRun && !params?.skipPreload) {
    delta = await page({ limit: getMaxEventsPerRun() });
  }
  if (typeof params?.sinceCursor === 'string') delta = await page({ cursor: params.sinceCursor });

  const result: EventResult = {
    event: strip(stored, resolveData),
    run: resultRun,
    step,
    hook,
    wait,
    ...(stepCreated ? { stepCreated: true } : {}),
    ...(resultRun ? { maxEvents: getMaxEventsForRun(resultRun) } : {}),
  };
  return delta ? { ...result, ...delta } : result;
}

// --- The Storage interface -----------------------------------------------------------------

export function createStorage(client: Client): Storage {
  const storage = {
    runs: {
      async get(id: string, params?: { resolveData?: EventsResolveData }) {
        const found = await getRun(client, id);
        if (!found) throw new WorkflowRunNotFoundError(id);
        return filterRun(found, params?.resolveData);
      },
      async list(params?: {
        workflowName?: string;
        status?: string | string[];
        pagination?: { limit?: number; cursor?: string; sortOrder?: 'asc' | 'desc' };
        resolveData?: EventsResolveData;
      }): Promise<PaginatedResponse<WorkflowRun>> {
        const direction = params?.pagination?.sortOrder ?? 'desc';
        const limit = Math.max(1, params?.pagination?.limit ?? 200);
        const clauses: string[] = [];
        const args: (string | number)[] = [];
        if (params?.workflowName) {
          clauses.push('workflow_name = ?');
          args.push(params.workflowName);
        }
        if (params?.status !== undefined) {
          const statuses = Array.isArray(params.status) ? params.status : [params.status];
          // An empty list matches nothing, like SQL `IN ()`.
          if (statuses.length === 0) return { data: [], cursor: null, hasMore: false };
          clauses.push(`status IN (${statuses.map(() => '?').join(', ')})`);
          args.push(...statuses);
        }
        const cursor = entityCursorClause(params?.pagination?.cursor, direction, 'run_id');
        if (cursor) {
          clauses.push(cursor.sql);
          args.push(...cursor.args);
        }
        const order = direction === 'asc' ? 'ASC' : 'DESC';
        const rows = await all(
          client,
          `SELECT doc FROM wf_runs ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
           ORDER BY created_at ${order}, run_id ${order} LIMIT ?`,
          [...args, limit + 1]
        );
        const hasMore = rows.length > limit;
        const data = (hasMore ? rows.slice(0, limit) : rows).map((row) => decode<WorkflowRun>(row.doc));
        const last = data.at(-1);
        return {
          data: data.map((item) => filterRun(item, params?.resolveData)),
          cursor: last ? entityCursor(last.createdAt, last.runId) : null,
          hasMore,
        };
      },
    },
    steps: {
      async get(runId: string, stepId: string, params?: { resolveData?: EventsResolveData }) {
        const found = await getStep(client, runId, stepId);
        if (!found) throw new WorkflowWorldError(`Step ${stepId} in run ${runId} not found`, { status: 404 });
        return filterStep(found, params?.resolveData);
      },
      async list(params: {
        runId: string;
        pagination?: { limit?: number; cursor?: string; sortOrder?: 'asc' | 'desc' };
        resolveData?: EventsResolveData;
      }): Promise<PaginatedResponse<Step>> {
        const direction = params.pagination?.sortOrder ?? 'desc';
        const limit = Math.max(1, params.pagination?.limit ?? 20);
        const clauses = ['run_id = ?'];
        const args: (string | number)[] = [params.runId];
        const cursor = entityCursorClause(params.pagination?.cursor, direction, 'step_id');
        if (cursor) {
          clauses.push(cursor.sql);
          args.push(...cursor.args);
        }
        const order = direction === 'asc' ? 'ASC' : 'DESC';
        const rows = await all(
          client,
          `SELECT doc FROM wf_steps WHERE ${clauses.join(' AND ')} ORDER BY created_at ${order}, step_id ${order} LIMIT ?`,
          [...args, limit + 1]
        );
        const hasMore = rows.length > limit;
        const data = (hasMore ? rows.slice(0, limit) : rows).map((row) => decode<Step>(row.doc));
        const last = data.at(-1);
        return {
          data: data.map((item) => filterStep(item, params.resolveData)),
          cursor: last ? entityCursor(last.createdAt, last.stepId) : null,
          hasMore,
        };
      },
    },
    events: {
      create(runId: string | null, data: AnyEventRequest, params?: CreateEventParams): Promise<EventResult> {
        return writeTransaction(client, (tx) => createEvent(tx, runId, data, params));
      },
      async get(runId: string, eventId: string, params?: { resolveData?: EventsResolveData }) {
        const slot = eventIdToSlot(eventId);
        const row =
          slot === null ? undefined : await first(client, 'SELECT doc FROM wf_events WHERE run_id = ? AND seq = ?', [runId, slot]);
        if (!row) throw new WorkflowWorldError(`Event ${eventId} in run ${runId} not found`, { status: 404 });
        return strip(decode<Event>(row.doc), params?.resolveData);
      },
      async list(params: {
        runId: string;
        pagination?: { limit?: number; cursor?: string; sortOrder?: 'asc' | 'desc' };
        resolveData?: EventsResolveData;
      }) {
        const result = await listEvents(client, params.runId, {
          cursor: params.pagination?.cursor,
          limit: params.pagination?.limit,
          sortOrder: params.pagination?.sortOrder,
        });
        const owner = await getRun(client, params.runId);
        return {
          ...result,
          data: result.data.map((event) => strip(event, params.resolveData)),
          ...(owner ? { maxEvents: getMaxEventsForRun(owner) } : {}),
        };
      },
      async listByCorrelationId(params: {
        runId: string;
        correlationId: string;
        pagination?: { limit?: number; cursor?: string; sortOrder?: 'asc' | 'desc' };
        resolveData?: EventsResolveData;
      }) {
        const result = await listEvents(client, params.runId, {
          correlationId: params.correlationId,
          cursor: params.pagination?.cursor,
          limit: params.pagination?.limit,
          sortOrder: params.pagination?.sortOrder,
        });
        return { ...result, data: result.data.map((event) => strip(event, params.resolveData)) };
      },
    },
    hooks: {
      async get(hookId: string, params?: { resolveData?: EventsResolveData }) {
        const found = await getHook(client, hookId);
        if (!found || !(await isHookLive(client, found))) throw new HookNotFoundError(hookId);
        return filterHook(found, params?.resolveData);
      },
      async getByToken(token: string, params?: { resolveData?: EventsResolveData }) {
        const found = await getHookByToken(client, token);
        if (!found || !(await isHookLive(client, found))) throw new HookNotFoundError(token);
        return filterHook(found, params?.resolveData);
      },
      async list(params: {
        runId?: string;
        pagination?: { limit?: number; cursor?: string; sortOrder?: 'asc' | 'desc' };
        resolveData?: EventsResolveData;
      }): Promise<PaginatedResponse<Hook>> {
        const direction = params.pagination?.sortOrder ?? 'asc';
        const limit = Math.max(1, params.pagination?.limit ?? 20);
        const clauses: string[] = [];
        const args: (string | number)[] = [];
        if (params.runId) {
          clauses.push('run_id = ?');
          args.push(params.runId);
        }
        const cursor = entityCursorClause(params.pagination?.cursor, direction, 'hook_id');
        if (cursor) {
          clauses.push(cursor.sql);
          args.push(...cursor.args);
        }
        const order = direction === 'asc' ? 'ASC' : 'DESC';
        const rows = await all(
          client,
          `SELECT doc FROM wf_hooks ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
           ORDER BY created_at ${order}, hook_id ${order}`,
          args
        );
        const data: Hook[] = [];
        let hasMore = false;
        for (const row of rows) {
          const found = decode<Hook>(row.doc);
          if (!(await isHookLive(client, found))) continue;
          if (data.length === limit) {
            hasMore = true;
            break;
          }
          data.push(found);
        }
        const last = data.at(-1);
        return {
          data: data.map((item) => filterHook(item, params.resolveData)),
          cursor: last ? entityCursor(last.createdAt, last.hookId) : null,
          hasMore,
        };
      },
    },
  };
  // The interface's overloads narrow the return type by `resolveData`; the implementations above
  // honour that at runtime, which TypeScript cannot check against one signature.
  return storage as unknown as Storage;
}
