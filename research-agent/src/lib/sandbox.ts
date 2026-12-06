import {
  AuthenticationError,
  MicroVM,
  MicroVmImageNotReadyError,
  MicroVmNotFoundError,
  MicroVmQuotaExceededError,
  type MicroVmStatus,
} from '@gigadrive/sdk';
import { eq } from 'drizzle-orm';
import { FatalError, RetryableError } from 'workflow';

import { db, schema } from '@/db';

/**
 * Each question gets up to two microVMs, started the first time a tool needs them:
 *
 * - `web` may reach the internet. It runs search and fetch, so pages the agent reads never
 *   touch the app's own Function.
 * - `python` has outbound traffic turned off. It runs the code the model writes, which can
 *   therefore reach nothing outside its microVM.
 *
 * A microVM is started in a step of its own and used by the next one, and every command has a
 * short limit, so no step comes near the platform's 30-second request limit. Both stop when the
 * question finishes; their own timeout stops them if the app never gets that far.
 */
export type SandboxKind = 'web' | 'python';

const IMAGE = 'python3.13';
const LIFETIME = '20m';
const CREATE_TIMEOUT_MS = 12_000;
const WEB_TIMEOUT_MS = 12_000;
const PYTHON_TIMEOUT_MS = 10_000;
const MAX_OUTPUT_CHARS = 4_000;
/** Model-written code runs as this unprivileged user, so every process it leaves behind can be found and killed. */
const PYTHON_USER = 'nobody';
const DONE: MicroVmStatus[] = ['stopping', 'stopped', 'failed'];

/** A tool call that failed in a way the agent can work around: a page that does not load, a slow command. */
export class ToolError extends Error {
  override name = 'ToolError';
}

/** Search Wikipedia and fetch pages as text, with the Python standard library only. */
const WEB_TOOL = String.raw`
import html, html.parser, json, re, sys, urllib.parse, urllib.request

UA = 'research-agent/1.0 (a Gigadrive Network template)'

def get(url):
    req = urllib.request.Request(url, headers={'User-Agent': UA, 'Accept': 'text/html,application/json;q=0.9,*/*;q=0.5'})
    with urllib.request.urlopen(req, timeout=10) as res:
        body = res.read(800_000)
        return res.geturl(), res.headers.get('content-type', ''), body.decode(res.headers.get_content_charset() or 'utf-8', 'replace')

class Text(html.parser.HTMLParser):
    SKIP = {'script', 'style', 'noscript', 'svg', 'nav', 'footer', 'header', 'form', 'aside'}
    BREAK = {'p', 'br', 'li', 'h1', 'h2', 'h3', 'h4', 'tr', 'div', 'section'}
    def __init__(self):
        super().__init__()
        self.parts, self.skipping, self.title, self.in_title = [], 0, '', False
    def handle_starttag(self, tag, attrs):
        if tag in self.SKIP: self.skipping += 1
        if tag == 'title': self.in_title = True
        if tag in self.BREAK: self.parts.append('\n')
    def handle_endtag(self, tag):
        if tag in self.SKIP and self.skipping: self.skipping -= 1
        if tag == 'title': self.in_title = False
    def handle_data(self, data):
        if self.in_title: self.title += data
        elif not self.skipping: self.parts.append(data)

def wiki_title(url):
    m = re.match(r'https?://en\.wikipedia\.org/wiki/([^#?]+)', url)
    return urllib.parse.unquote(m.group(1)).replace('_', ' ') if m else None

def search(query):
    params = urllib.parse.urlencode({'action': 'query', 'list': 'search', 'srsearch': query, 'srlimit': 6, 'format': 'json', 'utf8': 1})
    hits = json.loads(get('https://en.wikipedia.org/w/api.php?' + params)[2])['query']['search']
    return [{'title': h['title'], 'url': 'https://en.wikipedia.org/wiki/' + urllib.parse.quote(h['title'].replace(' ', '_')),
             'snippet': html.unescape(re.sub(r'<[^>]+>', '', h['snippet']))} for h in hits]

def fetch(url):
    title = wiki_title(url)
    if title:
        params = urllib.parse.urlencode({'action': 'query', 'prop': 'extracts', 'explaintext': 1, 'redirects': 1, 'titles': title, 'format': 'json'})
        page = next(iter(json.loads(get('https://en.wikipedia.org/w/api.php?' + params)[2])['query']['pages'].values()))
        return {'url': url, 'title': page.get('title', title), 'text': page.get('extract', '')[:6000]}
    final, ctype, body = get(url)
    if 'html' in ctype:
        parser = Text(); parser.feed(body)
        text, title = ''.join(parser.parts), parser.title.strip()
    else:
        text, title = body, ''
    text = re.sub(r'\n\s*\n+', '\n\n', re.sub(r'[ \t\r\f\v]+', ' ', text)).strip()
    return {'url': final, 'title': title or final, 'text': text[:6000]}

try:
    result = search(sys.argv[2]) if sys.argv[1] == 'search' else fetch(sys.argv[2])
    print(json.dumps({'ok': True, 'result': result}))
except Exception as error:
    print(json.dumps({'ok': False, 'error': f'{type(error).__name__}: {error}'}))
`;

const column = { web: schema.research.webVmId, python: schema.research.pythonVmId } as const;

async function stopQuietly(vm: MicroVM): Promise<void> {
  if (DONE.includes(vm.status)) return;
  try {
    await vm.stop();
  } catch (error) {
    if (!(error instanceof MicroVmNotFoundError)) throw error;
  }
}

/**
 * Makes sure the question has a running microVM of this kind and returns its id. Run it in a
 * step of its own: starting a microVM takes a few seconds.
 */
export async function startSandbox(researchId: string, kind: SandboxKind): Promise<string> {
  const [row] = await db.select({ id: column[kind] }).from(schema.research).where(eq(schema.research.id, researchId));
  if (row?.id) {
    try {
      const current = await MicroVM.get(row.id);
      if (current.status === 'running') return current.id;
      // Paused, starting or failing: stop it before a new one takes its place in the column.
      await stopQuietly(current);
    } catch (error) {
      if (!(error instanceof MicroVmNotFoundError)) throw error;
    }
  }

  let vm: MicroVM;
  try {
    vm = await MicroVM.create({
      image: IMAGE,
      vcpus: 1,
      memoryMb: 1024,
      network: kind === 'web' ? 'allow' : 'deny',
      timeout: LIFETIME,
      // stopSandboxes finds the question's microVMs by this, including one whose id never got saved.
      metadata: { app: 'research-agent', research: researchId, kind },
      signal: AbortSignal.timeout(CREATE_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      throw new FatalError('No Gigadrive credential for microVMs. Locally, set the API key variables from .env.example.');
    }
    if (error instanceof MicroVmQuotaExceededError || error instanceof MicroVmImageNotReadyError) {
      throw new RetryableError(error.message, { retryAfter: '20s' });
    }
    throw error;
  }
  await db.update(schema.research).set({ [kind === 'web' ? 'webVmId' : 'pythonVmId']: vm.id }).where(eq(schema.research.id, researchId));
  if (kind === 'web') await vm.files.write('/workspace/web.py', WEB_TOOL);
  return vm.id;
}

async function running(vmId: string): Promise<MicroVM> {
  try {
    const vm = await MicroVM.get(vmId);
    if (vm.status === 'running') return vm;
  } catch (error) {
    if (!(error instanceof MicroVmNotFoundError)) throw error;
  }
  throw new ToolError('The sandbox stopped before the tool could run. The next tool call starts a new one.');
}

function clip(text: string, max = MAX_OUTPUT_CHARS): string {
  return text.length > max ? `${text.slice(0, max)}\n[... ${text.length - max} more characters cut]` : text;
}

export type SearchHit = { title: string; url: string; snippet: string };
export type Page = { url: string; title: string; text: string };

async function webTool<T>(vmId: string, command: 'search' | 'fetch', arg: string): Promise<T> {
  const vm = await running(vmId);
  const result = await vm.run('python3', ['/workspace/web.py', command, arg], { timeout: WEB_TIMEOUT_MS });
  if (result.timedOut) throw new ToolError(`${command} took longer than ${WEB_TIMEOUT_MS / 1000} seconds`);
  let parsed: { ok?: boolean; result?: T; error?: string };
  try {
    parsed = JSON.parse(result.stdout.trim() || '{}') as typeof parsed;
  } catch {
    throw new ToolError(clip(result.stderr || result.stdout, 300) || 'The tool printed no result');
  }
  if (!parsed.ok || parsed.result === undefined) throw new ToolError(parsed.error ?? (clip(result.stderr, 300) || 'no output'));
  return parsed.result;
}

export function searchWeb(vmId: string, query: string): Promise<SearchHit[]> {
  return webTool<SearchHit[]>(vmId, 'search', query);
}

export function fetchPage(vmId: string, url: string): Promise<Page> {
  return webTool<Page>(vmId, 'fetch', url);
}

/**
 * Runs model-written Python with no network access, as an unprivileged user. The command limit
 * kills the program, not processes it started in the background, so everything that user still
 * runs afterwards is killed too, before the microVM is used again.
 */
export async function runPython(vmId: string, code: string): Promise<{ output: string; exitCode: number | null }> {
  const vm = await running(vmId);
  await vm.files.write('/workspace/main.py', code);
  const result = await vm.run('python3', ['/workspace/main.py'], { user: PYTHON_USER, cwd: '/tmp', timeout: PYTHON_TIMEOUT_MS });
  // kill(-1) signals every process this user may signal, which is all of its own, except itself.
  await vm.run('python3', ['-c', 'import os, signal\ntry: os.kill(-1, signal.SIGKILL)\nexcept ProcessLookupError: pass'], {
    user: PYTHON_USER,
    timeout: 3_000,
  });
  const output = [result.stdout, result.stderr].filter(Boolean).join('\n').trim();
  return {
    output: clip(result.timedOut ? `${output}\n[stopped after ${PYTHON_TIMEOUT_MS / 1000} seconds]` : output || '(no output)'),
    exitCode: result.exitCode,
  };
}

/**
 * Stops every microVM of the question: the ones it saved, and any it started without saving the
 * id (a create that timed out after the platform began it, or a database write that failed).
 * Safe to call more than once.
 */
export async function stopSandboxes(researchId: string): Promise<void> {
  const [row] = await db
    .select({ web: schema.research.webVmId, python: schema.research.pythonVmId })
    .from(schema.research)
    .where(eq(schema.research.id, researchId));
  const stopped = new Set<string>();
  for (const id of [row?.web, row?.python]) {
    if (!id) continue;
    try {
      await stopQuietly(await MicroVM.get(id));
    } catch (error) {
      if (!(error instanceof MicroVmNotFoundError)) throw error;
    }
    stopped.add(id);
  }
  for (const status of ['pending', 'starting', 'running', 'paused'] as const) {
    for await (const vm of MicroVM.list({ status })) {
      if (vm.metadata.research === researchId && !stopped.has(vm.id)) await stopQuietly(vm);
    }
  }
}
