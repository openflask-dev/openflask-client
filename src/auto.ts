// OpenFlask at work in a project without being asked for: `flask init` puts hooks in Claude Code's settings of the clone, and they
// call `flask hook <event>`. At the start of a session the agent is told that programming here is done as an OpenFlask run, whose
// phases are subagents and whose overview the person sees. A protected file is changed only when the person says so.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { personSaid, withPerson } from './together';
import { CONTEXT_DIR, git, glob, readRun, repositoryOf, tryGit, type LocalRun } from './run';
import type { PipelineNode, Standards } from './standards';

type Repository = Standards['repositories'][number];
type Answer = Record<string, unknown> | null;

export interface HookInput {
  // Set when a subagent, and not the main conversation, is at work.
  agent_id?: string;
  tool_input?: { file_path?: string; notebook_path?: string };
}

// ---- what the agent is told ----

const entryOf = (p: Standards['pipelines'][number]): PipelineNode | undefined =>
  p.spec.nodes.find((n) => n.id === p.spec.entry);

export function rules(repo: Repository, standards: Standards, run: LocalRun | null): string {
  const agentFirst = standards.pipelines.filter((p) => entryOf(p)?.type === 'agent');
  const choices = agentFirst.filter((p) => p.takes === 'task' && p.useWhen);
  const more = agentFirst.find((p) => p.takes === 'job' && entryOf(p)?.commit);
  const paths = [...repo.protectedPaths, ...standards.checks.alwaysProtected];
  const node = run?.node ? run.spec.nodes.find((n) => n.id === run.node) : undefined;
  return [
    `OpenFlask is on in this repository (${repo.id}). Programming here is done as an OpenFlask run on this machine: always in the same phases, each done by a subagent of its own, with an overview the person can follow. They set this up once and do not have to ask for it.`,
    'A question, an explanation or a look around is not a run: answer it as you always do.',
    'Any request to change the repository, however small, is a run:',
    [
      '1. Ask first only if you could not say what is wanted. Do not explore, plan or edit yourself: the phases do that.',
      `2. Choose the pipeline by what the request is:\n${choices.map((p) => `   - ${p.id} ("${p.name}"): ${p.useWhen}`).join('\n')}${more ? `\n   - ${more.id}: a change or addition to what the last run here did (it goes on, on the same branch)` : ''}`,
      'Every comment you make about a run is one line that begins "◆ OpenFlask |", as the commands give it: write it exactly so, and add no comment of your own between phases. Before your first command, write: "◆ OpenFlask | Pipeline: <its name> | REASON: <why this pipeline, in a few words>".',
      `3. Run \`flask run '<the request>' --pipeline <id>\` in the clone. The first line of the request is a title of at most 60 characters, which names the run in the dashboard; after an empty line, give the request in the person's words, and add what a reader who has not seen this conversation needs to know. For an issue: \`flask run --issue <number>\`.`,
      '4. Do what each `flask` command says is next, until the run has ended. OpenFlask shows the person each phase as it starts and ends, so do not tell them that again; at the end, the command gives you the last overview to say.',
      '5. A run that ends well is pushed and its pull request opened by `flask` itself, as on the server. Never merge it unless the person asks.',
    ].join('\n'),
    'In a phase the person takes part in, they decide: `flask ask` gives you what to show them, and only their answer moves it on, with `flask approve` or `flask revise`. Never run either on your own judgement, and never ask for them by name: just ask whether they are happy.',
    'A parent issue with sub-issues is a work stream: `flask run --stream <number>`. It builds them one after another on a stream branch, with one pull request at the end. Carry on with each step it prints, without asking between them.',
    'Only when the person says to do something without OpenFlask, do it directly. If uncommitted changes stop a run from starting, tell the person and ask what to do with them.',
    "Such a run is here, on this machine. Start a job on OpenFlask's servers only when the person asks for one.",
    ...(paths.length ? [`Protected files, which only the person may decide to change: ${paths.join(', ')}.`] : []),
    ...(run && node
      ? [
          `A run is under way: "${run.task.split('\n')[0].slice(0, 200)}", at the phase ${node.display.name}. \`flask next\` says how to go on, and \`flask run --stop\` ends it.`,
        ]
      : []),
  ].join('\n\n');
}

// ---- the hooks ----

const fileOf = (top: string, input: HookInput): string => {
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  if (!path) return '';
  const full = resolve(top, path);
  // Through a link, a protected file would have another name. One that is new has only its folder to follow.
  const real = existsSync(full)
    ? realpathSync(full)
    : existsSync(dirname(full))
      ? join(realpathSync(dirname(full)), basename(full))
      : full;
  return relative(realpathSync(top), real);
};

export function beforeEdit(top: string, input: HookInput, repo: Repository, standards: Standards): Answer {
  const file = fileOf(top, input);
  if (!file || file.startsWith('..') || file.startsWith(`${CONTEXT_DIR}/`)) return null;
  const decide = (permissionDecision: 'ask' | 'deny', permissionDecisionReason: string): Answer => ({
    hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision, permissionDecisionReason },
  });
  const run = readRun(top);
  const guarded = [...repo.protectedPaths, ...standards.checks.alwaysProtected].some((p) => glob(p).test(file));
  if (run?.node) {
    // The run's own check would turn the whole run down for it.
    if (guarded)
      return decide(
        'deny',
        `${file} is a protected file of this project, and a run may not change it. Do not work around this: if the task needs it, say so in your output and end the phase as blocked.`,
      );
    const node = run.spec.nodes.find((n) => n.id === run.node);
    if (withPerson(node) && run.together?.stage === 'propose')
      return decide(
        'deny',
        'This phase is at its proposal: nothing is changed until the person agrees on the direction.',
      );
    // In a phase they take part in, the person may have the conversation make a change itself.
    if (!input.agent_id && !withPerson(node))
      return decide(
        'deny',
        'An OpenFlask run is under way, and its phases are done by subagents, not in this conversation. `flask next` says which one to start; `flask run --stop` ends the run, if the person wants that.',
      );
    return null;
  }
  return guarded
    ? decide('ask', `${file} is a protected file of this project: only the person may decide to change it.`)
    : null;
}

// What the person is to be shown, from the command that has it to the hook that runs right after that command.
const overviewFile = (top: string): string => resolve(top, git(top, 'rev-parse', '--git-path', 'flask-overview'));
export const keepForPerson = (top: string, text: string): void => writeFileSync(overviewFile(top), text);

function showPerson(top: string): Answer {
  const file = overviewFile(top);
  if (!existsSync(file)) return null;
  const text = readFileSync(file, 'utf8');
  rmSync(file);
  // Shown as it is, not as Markdown.
  return { systemMessage: `\n${text.replace(/\*\*|^#+ |`/gm, '').replace(/ {2}$/gm, '')}\n` };
}

export const isOn = (top: string): boolean => tryGit(top, 'config', '--bool', 'flask.auto') === 'true';
export const turn = (top: string, on: boolean): void => void git(top, 'config', 'flask.auto', String(on));

export function onHook(event: string, top: string, input: HookInput, standards: Standards): Answer {
  const repo = repositoryOf(top, standards);
  if (event === 'session-start')
    return {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: rules(repo, standards, readRun(top)),
      },
    };
  if (event === 'prompt') return (personSaid(top), null);
  if (event === 'after-command') return showPerson(top);
  if (event === 'before-edit') return beforeEdit(top, input, repo, standards);
  throw new Error(`unknown hook "${event}"`);
}

// ---- flask init ----

const EVENTS: Array<{ event: string; name: string; matcher?: string }> = [
  { event: 'SessionStart', name: 'session-start' },
  { event: 'UserPromptSubmit', name: 'prompt' },
  { event: 'PreToolUse', name: 'before-edit', matcher: 'Edit|Write|MultiEdit|NotebookEdit' },
  { event: 'PostToolUse', name: 'after-command', matcher: 'Bash' },
];

// What a run needs at every phase, so that the person is not asked each time. Publishing is not among them.
const ALLOWED = [
  'Bash(flask run:*)',
  'Bash(flask next:*)',
  'Bash(flask done:*)',
  'Bash(flask ask:*)',
  'Bash(flask approve:*)',
  'Bash(flask revise:*)',
  `Read(${CONTEXT_DIR}/**)`,
  `Edit(${CONTEXT_DIR}/**)`,
];

interface Hook {
  type: string;
  command?: string;
  args?: string[];
  timeout?: number;
}
type Hooks = Record<string, Array<{ matcher?: string; hooks?: Hook[] }>>;
interface Settings {
  env?: Record<string, string>;
  statusLine?: { type: string; command: string; refreshInterval?: number };
  hooks?: Hooks;
  permissions?: { allow?: string[] };
}

const isOurs = (h: Hook): boolean => /flask(\.js)?"? hook [a-z-]+/.test([h.command, ...(h.args ?? [])].join(' '));
const settingsFile = (top: string): string => join(top, '.claude', 'settings.local.json');

function readSettings(top: string): Settings {
  const file = settingsFile(top);
  if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Settings;
  } catch {
    throw new Error(`${file} is not plain JSON, so it was left alone`);
  }
}

export const hasHooks = (top: string): boolean =>
  Object.values(readSettings(top).hooks ?? {}).some((groups) => groups.some((g) => g.hooks?.some(isOurs)));

// A phase is waited for: in the background, nobody can tell whether the run is still going. Claude Code reads this when a
// session starts, and it holds for every subagent of the project, so it is there only while OpenFlask is on.
const WAIT = { CLAUDE_CODE_FORK_SUBAGENT: '0' };

export function waitForSubagents(top: string, wait: boolean): void {
  const settings = readSettings(top);
  const env: Record<string, string> = { ...settings.env, ...WAIT };
  if (!wait) delete env.CLAUDE_CODE_FORK_SUBAGENT;
  writeFileSync(settingsFile(top), `${JSON.stringify({ ...settings, env }, null, 2)}\n`);
}

// Puts the hooks in the project's settings, in place of any it put there before, and leaves the rest of the file alone.
// A clone set up by an earlier client has no hook that tells of the person's message until "flask init" is run again.
export const hearsPerson = (top: string): boolean =>
  (readSettings(top).hooks?.UserPromptSubmit ?? []).some((g) => g.hooks?.some(isOurs));

export function writeHooks(top: string, client: string, ownStatusLine = false): string {
  const settings = readSettings(top);
  const hooks: Hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const kept = groups
      .map((g) => ({ ...g, hooks: g.hooks?.filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks?.length);
    if (kept.length) hooks[event] = kept;
  }
  for (const e of EVENTS)
    (hooks[e.event] ??= []).push({
      ...(e.matcher ? { matcher: e.matcher } : {}),
      // Both named in full: an agent started from the desktop has no shell's PATH, and Python has a "flask" too.
      hooks: [{ type: 'command', command: process.execPath, args: [client, 'hook', e.name], timeout: 15 }],
    });
  const allow = [...new Set([...(settings.permissions?.allow ?? []), ...ALLOWED])];
  const env = { ...settings.env, ...WAIT };
  // Theirs, where they have one, stays.
  const ours = !settings.statusLine || settings.statusLine.command.endsWith(' statusline');
  const statusLine =
    ours && !ownStatusLine
      ? { type: 'command', command: `"${process.execPath}" "${client}" statusline`, refreshInterval: 2 }
      : settings.statusLine;
  const file = settingsFile(top);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `${JSON.stringify({ ...settings, env, ...(statusLine ? { statusLine } : {}), permissions: { ...settings.permissions, allow }, hooks }, null, 2)}\n`,
  );
  return file;
}
