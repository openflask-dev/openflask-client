// `faber report <agent>`: what an agent's hooks run. It tells Faber what the person's agent is doing
// on their step: the tool and file names, the changed files and the commits. Prompts and replies go
// only where sharing was turned on. It says nothing, never fails the agent, and does not wait.
import { execFileSync, spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { RestApi } from './api';
import { findMark, type StageMark } from './mark';

export interface ProgressReport {
  activity?: { tool: string; file?: string };
  files?: string[];
  commits?: Array<{ sha: string; subject: string }>;
  entries?: Array<{ type: 'user' | 'assistant'; text: string }>;
}

type Payload = Record<string, unknown>;

const string = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);

// Where the agent is working, as each agent says it.
export function directories(payload: Payload, cwd = process.cwd()): string[] {
  const roots = Array.isArray(payload.workspace_roots) ? payload.workspace_roots.filter((r): r is string => typeof r === 'string') : [];
  const said = string(payload.cwd);
  // Cursor runs a user's hooks from its own folder, so its workspace comes first.
  return roots.length ? roots : [said ?? cwd];
}

export function strip(text: string): string {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[private key removed]')
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_\w{20,}|sk-[\w-]{16,}|lin_api_\w{16,}|AKIA[0-9A-Z]{16}|xox[baprs]-[\w-]{10,}|eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}|f(?:ct|aber)_[\w-]{16,})\b/g, '[credential removed]')
    .replace(/(\bBearer\s+)[\w.~+/-]{16,}=*/gi, '$1[credential removed]')
    .replace(/\b([\w-]*(?:password|passwd|secret|token|api[_-]?key)[\w-]*["']?\s*[:=]\s*["']?)[^\s"',]{6,}/gi, '$1[removed]')
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:)[^\s/@]+@/gi, '$1[removed]@');
}

// Only a file's name, and only one inside the checkout.
function inside(top: string, file: string | undefined): string | undefined {
  if (!file) return undefined;
  const path = relative(top, resolve(top, file));
  return path && !path.startsWith('..') && !isAbsolute(path) ? path : undefined;
}

// What one hook call says, in each agent's words. Nothing else of the payload is read.
export function fromHook(payload: Payload, top: string, shared: boolean): { report: ProgressReport; state: boolean } {
  const event = string(payload.hook_event_name) ?? string(payload.hook) ?? '';
  const input = (payload.tool_input ?? {}) as Payload;
  const file = inside(top, string(payload.file_path) ?? string(input.file_path) ?? string(input.filePath) ?? string(input.notebook_path) ?? string(input.path));
  const said = (type: 'user' | 'assistant', text: unknown): ProgressReport => {
    const words = string(text);
    return shared && words ? { entries: [{ type, text: strip(words).slice(0, 20_000) }] } : {};
  };
  switch (event) {
    case 'PostToolUse':
    case 'postToolUse':
    case 'tool':
      return { report: { activity: { tool: string(payload.tool_name) ?? 'tool', ...(file ? { file } : {}) } }, state: true };
    case 'afterFileEdit':
      return { report: { activity: { tool: 'edit', ...(file ? { file } : {}) } }, state: true };
    case 'UserPromptSubmit':
    case 'beforeSubmitPrompt':
    case 'prompt':
      return { report: said('user', payload.prompt), state: false };
    case 'afterAgentResponse':
      return { report: said('assistant', payload.text), state: false };
    case 'Stop':
    case 'stop':
    case 'idle':
      return { report: { activity: { tool: 'waiting for you' }, ...said('assistant', payload.last_assistant_message ?? payload.reply) }, state: true };
    case 'SessionEnd':
      return { report: { activity: { tool: 'session ended' } }, state: true };
    default:
      return { report: {}, state: false };
  }
}

export function gitState(top: string, baseBranch: string): Pick<ProgressReport, 'files' | 'commits'> {
  const git = (...args: string[]): string[] => {
    try {
      return execFileSync('git', args, { cwd: top, stdio: 'pipe', timeout: 5000 }).toString().split('\n').filter(Boolean);
    } catch {
      return [];
    }
  };
  const since = `origin/${baseBranch}`;
  const committed = git('diff', '--name-only', `${since}...HEAD`);
  const open = git('status', '--porcelain', '--untracked-files=all', '--', '.', ':!.faber-run').map((line) => line.slice(3).split(' -> ').at(-1)!);
  return {
    files: [...new Set([...committed, ...open])].slice(0, 200),
    commits: git('log', '--format=%h%x09%s', '-n', '50', `${since}..HEAD`).map((line) => {
      const [sha, ...subject] = line.split('\t');
      return { sha, subject: subject.join('\t') };
    }),
  };
}

function held(payload: Payload): { top: string; mark: StageMark } | null {
  for (const directory of directories(payload)) {
    const found = findMark(directory);
    if (found) return found;
  }
  return null;
}

export async function send(api: Pick<RestApi, 'progress'>, payload: Payload): Promise<boolean> {
  const found = held(payload);
  if (!found) return false;
  const top = realpathSync(found.top);
  const { report, state } = fromHook(payload, top, found.mark.share);
  if (!state && !report.entries) return false;
  await api.progress(found.mark.jobId, { ...report, ...(state ? gitState(top, found.mark.baseBranch) : {}) });
  return true;
}

const read = (stream: NodeJS.ReadableStream): Promise<string> =>
  new Promise((done) => {
    let text = '';
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => (text.length < 1_000_000 ? (text += chunk) : undefined));
    stream.on('end', () => done(text));
    stream.on('error', () => done(text));
  });

// Reads what the hook was given and, if this is a checkout holding a step, passes it to a process of
// its own to send: the agent is not kept waiting for the network.
export async function reportCommand(sending: boolean, api: () => Pick<RestApi, 'progress'>): Promise<void> {
  try {
    const text = await read(process.stdin);
    const payload = JSON.parse(text) as Payload;
    if (sending) return void (await send(api(), payload));
    if (!held(payload)) return;
    const child = spawn(process.execPath, [resolve(__dirname, 'faber.js'), 'report', '--send'], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
    child.on('error', () => undefined);
    child.stdin.on('error', () => undefined);
    child.stdin.end(text);
    child.unref();
  } catch {
    // A report that cannot be made is dropped.
  }
}
