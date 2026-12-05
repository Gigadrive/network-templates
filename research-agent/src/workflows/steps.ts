import { and, eq, notInArray } from 'drizzle-orm';
import { getWritable } from 'workflow';

import { db, schema } from '@/db';
import { ask, askJson, tokensLeft } from '@/lib/gateway';
import { fetchPage, runPython, searchWeb, stopSandboxes } from '@/lib/sandbox';
import { settleTokens, today } from '@/lib/usage';

import type { Action, Note, Outline, Plan, Progress } from './types';

// Every function here is a durable step: the Workflow SDK records its result in the event log,
// so a step that finished never runs again, even when the run is resumed on another Function.
// Each one does a single model call or tool call, which keeps it well inside one request.

type ProgressInput = Progress extends infer P ? (P extends Progress ? Omit<P, 'at'> : never) : never;

/** Appends to the run's stream, which the page reads while the question is researched. */
async function emit(progress: ProgressInput): Promise<void> {
  const writer = getWritable<Progress>().getWriter();
  try {
    await writer.write({ ...progress, at: Date.now() } as Progress);
  } finally {
    writer.releaseLock();
  }
}

const AGENT =
  'You are a careful research assistant. You gather facts with tools before you write, prefer primary and ' +
  'encyclopedic sources, and never invent sources or numbers.';

function notesForPrompt(notes: Note[], budget: number): string {
  if (notes.length === 0) return '(nothing yet)';
  // Newest notes in full, older ones shortened, so the prompt stays a predictable size.
  const parts: string[] = [];
  let used = 0;
  for (let i = notes.length - 1; i >= 0; i--) {
    const note = notes[i]!;
    const room = Math.max(400, Math.min(note.text.length, budget - used));
    const text = note.text.length > room ? `${note.text.slice(0, room)} [...]` : note.text;
    parts.unshift(`#${i + 1} ${note.tool}(${note.input})\n${text}`);
    used += text.length;
  }
  return parts.join('\n\n');
}

export async function planResearch(researchId: string, question: string): Promise<Plan> {
  'use step';
  await db.update(schema.research).set({ status: 'running' }).where(eq(schema.research.id, researchId));
  const plan = await askJson<{ steps?: unknown }>(
    researchId,
    AGENT,
    `Question: ${question}\n\nWrite a short research plan: 3 to 5 concrete things to find out. ` +
      'Answer as JSON: {"steps": ["...", "..."]}',
    400
  );
  const steps = Array.isArray(plan.steps)
    ? plan.steps.filter((step): step is string => typeof step === 'string').slice(0, 5)
    : [];
  if (steps.length === 0) steps.push(`Find reliable sources on: ${question}`);
  await emit({ kind: 'plan', steps });
  return { steps };
}

export async function decideNext(
  researchId: string,
  question: string,
  plan: Plan,
  notes: Note[],
  callsLeft: number
): Promise<Action> {
  'use step';
  // Keep half of the budget for writing.
  const [row] = await db
    .select({ reserved: schema.research.tokensReserved })
    .from(schema.research)
    .where(eq(schema.research.id, researchId));
  if (callsLeft <= 0 || (await tokensLeft(researchId)) < (row?.reserved ?? 0) / 2) {
    const thought = 'That is enough research; time to write the report.';
    await emit({ kind: 'thought', text: thought });
    return { tool: 'write', thought };
  }

  const answer = await askJson<{ thought?: unknown; tool?: unknown; input?: unknown }>(
    researchId,
    AGENT,
    `Question: ${question}\n\nPlan:\n${plan.steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}\n\n` +
      `What you found so far:\n${notesForPrompt(notes, 9_000)}\n\n` +
      `You have ${callsLeft} tool calls left. Pick the single most useful next action:\n` +
      '- "search": search Wikipedia. input is a short search query.\n' +
      '- "fetch": read a web page as text. input is an absolute https URL, usually one a search returned.\n' +
      '- "python": run Python 3 with the standard library and no network, to calculate or check numbers. ' +
      'input is the program; print the result.\n' +
      '- "write": stop researching and write the report. Choose it once the plan is covered.\n' +
      'Answer as JSON: {"thought": "one sentence on why", "tool": "search|fetch|python|write", "input": "..."}',
    700
  );
  const thought = typeof answer.thought === 'string' ? answer.thought.slice(0, 400) : '';
  const input = typeof answer.input === 'string' ? answer.input.trim() : '';
  const tool = answer.tool;
  if ((tool === 'search' || tool === 'fetch' || tool === 'python') && input) {
    if (thought) await emit({ kind: 'thought', text: thought });
    return { tool, input: input.slice(0, 4_000), thought };
  }
  await emit({ kind: 'thought', text: thought || 'Ready to write the report.' });
  return { tool: 'write', thought };
}

export async function useTool(researchId: string, action: Extract<Action, { input: string }>): Promise<Note> {
  'use step';
  const { tool, input } = action;
  let note: Note;
  let summary: string;
  let ok = true;

  try {
    if (tool === 'search') {
      const hits = await searchWeb(researchId, input);
      note = {
        tool,
        input,
        text: hits.length ? hits.map((hit) => `- ${hit.title} (${hit.url}): ${hit.snippet}`).join('\n') : 'No results.',
        sources: [],
      };
      summary = hits.length ? `${hits.length} results: ${hits.slice(0, 3).map((hit) => hit.title).join(', ')}` : 'No results';
    } else if (tool === 'fetch') {
      if (!/^https?:\/\//i.test(input)) throw new Error('Only http and https URLs can be fetched');
      const page = await fetchPage(researchId, input);
      note = { tool, input, text: page.text || '(the page has no readable text)', sources: [{ title: page.title, url: page.url }] };
      summary = `${page.title} (${page.text.length.toLocaleString('en')} characters)`;
    } else {
      const result = await runPython(researchId, input);
      ok = result.exitCode === 0;
      note = { tool, input, text: `exit code ${result.exitCode}\n${result.output}`, sources: [] };
      summary = result.output.split('\n').slice(0, 4).join('\n');
    }
  } catch (error) {
    // A page that does not load or a query that fails is something the agent can work around,
    // so it becomes a note instead of failing the step. A microVM that cannot start still throws.
    const message = error instanceof Error ? error.message : String(error);
    if (/microVM|credential/i.test(message)) throw error;
    ok = false;
    note = { tool, input, text: `Failed: ${message}`, sources: [] };
    summary = message;
  }
  await emit({ kind: 'tool', tool, input: input.slice(0, 300), summary: summary.slice(0, 300), ok });
  return note;
}

export async function outlineReport(
  researchId: string,
  question: string,
  notes: Note[],
  sources: { title: string; url: string }[]
): Promise<Outline> {
  'use step';
  await emit({ kind: 'writing', text: 'Outlining the report' });
  const answer = await askJson<{ title?: unknown; sections?: unknown }>(
    researchId,
    AGENT,
    `Question: ${question}\n\nResearch notes:\n${notesForPrompt(notes, 12_000)}\n\n` +
      `Sources you can cite:\n${sources.map((source, i) => `[${i + 1}] ${source.title}`).join('\n') || '(none)'}\n\n` +
      'Outline a short report that answers the question: a title and 3 or 4 sections, each with 2 to 4 points ' +
      'the notes support. Answer as JSON: {"title": "...", "sections": [{"heading": "...", "points": ["..."]}]}',
    700
  );
  const sections = Array.isArray(answer.sections)
    ? answer.sections
        .map((section: { heading?: unknown; points?: unknown }) => ({
          heading: typeof section.heading === 'string' ? section.heading : '',
          points: Array.isArray(section.points) ? section.points.filter((p): p is string => typeof p === 'string') : [],
        }))
        .filter((section) => section.heading)
        .slice(0, 4)
    : [];
  if (sections.length === 0) sections.push({ heading: 'Findings', points: [] });
  return { title: typeof answer.title === 'string' && answer.title ? answer.title : question, sections };
}

export async function writeSection(
  researchId: string,
  question: string,
  outline: Outline,
  index: number,
  notes: Note[],
  sources: { title: string; url: string }[]
): Promise<string> {
  'use step';
  const section = outline.sections[index]!;
  await emit({ kind: 'writing', text: `Writing "${section.heading}"` });
  const body = await ask(
    researchId,
    AGENT,
    `Question: ${question}\nReport title: ${outline.title}\n` +
      `Sections: ${outline.sections.map((s) => s.heading).join(' / ')}\n\n` +
      `Research notes:\n${notesForPrompt(notes, 12_000)}\n\n` +
      `Sources:\n${sources.map((source, i) => `[${i + 1}] ${source.title} (${source.url})`).join('\n') || '(none)'}\n\n` +
      `Write only the section "${section.heading}", covering: ${section.points.join('; ') || 'the main findings'}. ` +
      'Use 80 to 160 words of plain Markdown: paragraphs and at most one bullet list, no heading. Stay on what ' +
      'the question asks; skip background it does not need. Cite sources inline as [1], [2] by their numbers ' +
      'above. If the notes do not support a claim, leave it out.',
    600
  );
  return body.trim();
}

export async function finishResearch(
  researchId: string,
  title: string,
  sections: { heading: string; body: string }[],
  sources: { title: string; url: string }[]
): Promise<void> {
  'use step';
  const report = [`# ${title}`, ...sections.map((section) => `## ${section.heading}\n\n${section.body}`)].join('\n\n');
  const tokens = await settle(researchId, { status: 'done', report, sources: JSON.stringify(sources) });
  await emit({ kind: 'done', tokens });
  await getWritable().close();
}

export async function failResearch(researchId: string, message: string): Promise<void> {
  'use step';
  await settle(researchId, { status: 'failed', error: message.slice(0, 1_000) });
  await emit({ kind: 'failed', message: message.slice(0, 500) });
  await getWritable().close();
}

/**
 * Records the outcome, stops the microVMs and settles the day's token count with what the
 * question really used. The status check makes a retried step settle only once.
 */
async function settle(
  researchId: string,
  outcome: { status: 'done' | 'failed'; report?: string; sources?: string; error?: string }
): Promise<number> {
  await stopSandboxes(researchId);
  const [row] = await db
    .update(schema.research)
    .set({ ...outcome, finishedAt: Date.now() })
    .where(and(eq(schema.research.id, researchId), notInArray(schema.research.status, ['done', 'failed'])))
    .returning();
  if (row) await settleTokens(today(new Date(row.createdAt)), row.tokensReserved, row.tokensUsed);
  return row?.tokensUsed ?? 0;
}
