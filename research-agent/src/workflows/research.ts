import {
  decideNext,
  failResearch,
  finishResearch,
  outlineReport,
  planResearch,
  prepareSandbox,
  useTool,
  writeSection,
} from './steps';
import type { Note } from './types';

/** Tool calls (search, fetch, Python) before the agent has to write. */
const MAX_TOOL_CALLS = 8;

/** Every page the notes can cite, numbered in the order the agent found them. */
function collectSources(notes: Note[]): { title: string; url: string }[] {
  const seen = new Map<string, { title: string; url: string }>();
  for (const note of notes) for (const source of note.sources) if (!seen.has(source.url)) seen.set(source.url, source);
  return [...seen.values()];
}

/**
 * Researches one question: plan, a loop of tool calls the model chooses, then an outline and one
 * section at a time. The workflow function itself only decides what runs next; every model call
 * and tool call is a step whose result is recorded, so a run picks up where it stopped after a
 * redeploy, a crash or a request that ran out of time.
 */
export async function researchWorkflow(researchId: string, question: string): Promise<void> {
  'use workflow';

  try {
    const plan = await planResearch(researchId, question);

    const notes: Note[] = [];
    for (let call = 0; call < MAX_TOOL_CALLS; call++) {
      const action = await decideNext(researchId, question, plan, notes, call, MAX_TOOL_CALLS - call);
      if (action.tool === 'write') break;
      const vmId = await prepareSandbox(researchId, action.tool === 'python' ? 'python' : 'web');
      notes.push(await useTool(vmId, call, action));
    }

    const sources = collectSources(notes);
    const outline = await outlineReport(researchId, question, notes, sources);
    const sections: { heading: string; body: string }[] = [];
    for (let index = 0; index < outline.sections.length; index++) {
      const body = await writeSection(researchId, question, outline, index, notes, sources);
      sections.push({ heading: outline.sections[index]!.heading, body });
    }
    await finishResearch(researchId, outline.title, sections, sources);
  } catch (error) {
    await failResearch(researchId, error instanceof Error ? error.message : String(error));
    throw error;
  }
}
