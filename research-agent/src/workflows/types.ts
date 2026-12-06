/**
 * What the page shows while a question is being researched. Each one is a chunk of the run's
 * stream. `key` names the line it belongs to, so a step that is retried after it wrote its line
 * replaces that line instead of adding a second one.
 */
export type Progress = { at: number; key: string } & (
  | { kind: 'plan'; steps: string[] }
  | { kind: 'thought'; text: string }
  | { kind: 'tool'; tool: 'search' | 'fetch' | 'python'; input: string; summary: string; ok: boolean }
  | { kind: 'writing'; text: string }
  | { kind: 'done'; tokens: number }
  | { kind: 'failed'; message: string }
);

/** One thing the agent learned, kept for later decisions and for the report. */
export type Note = {
  tool: 'search' | 'fetch' | 'python';
  input: string;
  /** What the agent sees of the result on later turns. */
  text: string;
  /** Pages it can cite. */
  sources: { title: string; url: string }[];
};

export type Plan = { steps: string[] };

export type Action =
  | { tool: 'search' | 'fetch' | 'python'; input: string; thought: string }
  | { tool: 'write'; thought: string };

export type Outline = { title: string; sections: { heading: string; points: string[] }[] };
