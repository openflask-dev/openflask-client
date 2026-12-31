// OpenFlask at work in a project without being asked for: `flask init` puts hooks in Claude Code's settings of the clone, and they
// call `flask hook <event>`. At the start of a session the agent is told that programming here is done as an OpenFlask run, whose
// phases are subagents and whose overview the person sees. A protected file is changed only when the person says so.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { remoteRepo } from './checkout';
import { pluginFile } from './opencode';
import { configPath } from './config';
import { heardBefore, personSaid, withPerson, type Host } from './together';
import { CONTEXT_DIR, git, glob, readRun, repositoryOf, tryGit, type LocalRun } from './run';
import type { PipelineNode, Standards } from './standards';

type Repository = Standards['repositories'][number];
type Answer = Record<string, unknown> | null;

export interface HookInput {
  // Set when a subagent, and not the main conversation, is at work.
  agent_id?: string;
  tool_input?: { file_path?: string; notebook_path?: string; command?: string };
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
      'Every comment you make about a run is one line that begins "◆ OpenFlask |", as the commands give it: write it exactly so, and add no comment of your own between phases. Just before a `flask run`, and at no other time, write: "◆ OpenFlask | Pipeline: <its name> | REASON: <why this pipeline, in a few words>".',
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

// The path with every link followed. The last parts may not exist yet: then the nearest folder that does is followed.
function realPath(path: string): string {
  if (existsSync(path) || dirname(path) === path) return realpathSync(path);
  return join(realPath(dirname(path)), basename(path));
}

const fileOf = (top: string, input: HookInput): string => {
  const path = input.tool_input?.file_path ?? input.tool_input?.notebook_path;
  // Through a link, a protected file would have another name.
  return path ? relative(realPath(top), realPath(resolve(top, path))) : '';
};

// The files a change is to: the one named, or, for Codex, those its patch names.
function changed(input: HookInput): HookInput[] {
  const patch = input.tool_input?.command;
  if (!patch) return [input];
  return [...patch.matchAll(/^\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)$/gm)].map((m) => ({
    ...input,
    tool_input: { file_path: m[1].trim() },
  }));
}

function beforeEdit(top: string, input: HookInput, repo: Repository, standards: Standards, host: Host): Answer {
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
    // Codex does the steps in the conversation itself, and does not say which calls are a subagent's.
    if (host === 'claude' && !input.agent_id && !withPerson(node))
      return decide(
        'deny',
        'An OpenFlask run is under way, and its phases are done by subagents, not in this conversation. `flask next` says which one to start; `flask run --stop` ends the run, if the person wants that.',
      );
    return null;
  }
  // Codex cannot ask the person, so there it is refused.
  return guarded
    ? decide(
        host === 'codex' ? 'deny' : 'ask',
        `${file} is a protected file of this project: only the person may decide to change it.`,
      )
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

// On where the clone says so; where it says nothing, when its repository is one the person has set up.
export function isOn(top: string): boolean {
  const said = tryGit(top, 'config', '--bool', 'flask.auto');
  return said ? said === 'true' : isListed(top);
}
// The agent a command is run by. Claude Code is looked for last: the others may have been started from it.
export const hostOf = (env: NodeJS.ProcessEnv): Host | null =>
  env.CODEX_THREAD_ID ? 'codex' : env.OPENCODE ? 'opencode' : env.CLAUDECODE ? 'claude' : null;

// Whether that agent tells of the person's messages here, so their answer can be told from its own. Without that,
// nothing may wait on it: Codex's hooks do nothing until trusted.
export function hearsHere(top: string, env: NodeJS.ProcessEnv): boolean {
  const host = hostOf(env);
  if (!host || !isOn(top)) return false;
  if (host === 'claude') return hearsPerson(top);
  const installed = host === 'codex' ? hooked(codexFile(env), 'UserPromptSubmit') : existsSync(pluginFile(env));
  return installed && heardBefore(top, host);
}

// Whether its hooks show the person the overviews too. OpenCode's plugin cannot: there the agent passes them on.
export const showsPerson = (top: string, env: NodeJS.ProcessEnv): boolean =>
  hostOf(env) !== 'opencode' && hearsHere(top, env);

export const turn = (top: string, on: boolean): void => void git(top, 'config', 'flask.auto', String(on));

export function onHook(
  event: string,
  top: string,
  input: HookInput,
  standards: Standards,
  host: Host = 'claude',
): Answer {
  const repo = repositoryOf(top, standards);
  if (event === 'session-start')
    return {
      hookSpecificOutput: {
        hookEventName: 'SessionStart',
        additionalContext: rules(repo, standards, readRun(top)),
      },
    };
  if (event === 'prompt') return (personSaid(top, host), null);
  if (event === 'after-command') return showPerson(top);
  if (event === 'before-edit') {
    for (const one of changed(input)) {
      const answer = beforeEdit(top, one, repo, standards, host);
      if (answer) return answer;
    }
    return null;
  }
  throw new Error(`unknown hook "${event}"`);
}

// ---- setting up ----
//
// The hooks and the right to run flask are the person's own, for every project, so a newer client's reach them all. A
// project adds only what would be wrong everywhere else, in its settings.local.json, which is not committed.

const EVENTS: Array<{ event: string; name: string; matcher?: string }> = [
  { event: 'SessionStart', name: 'session-start' },
  { event: 'UserPromptSubmit', name: 'prompt' },
  { event: 'PreToolUse', name: 'before-edit', matcher: 'Edit|Write|MultiEdit|NotebookEdit' },
  { event: 'PostToolUse', name: 'after-command', matcher: 'Bash' },
];

// What a run needs at every phase, so that the person is not asked each time.
const COMMANDS = ['run', 'next', 'done', 'ask', 'approve', 'revise'].map((c) => `Bash(flask ${c}:*)`);
const FILES = [`Read(${CONTEXT_DIR}/**)`, `Edit(${CONTEXT_DIR}/**)`];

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
const ourStatusLine = (s: Settings): boolean => Boolean(s.statusLine?.command.endsWith(' statusline'));
const projectFile = (top: string): string => join(top, '.claude', 'settings.local.json');
export const userFile = (env: NodeJS.ProcessEnv = process.env): string =>
  join(env.CLAUDE_CONFIG_DIR ?? join(env.HOME ?? homedir(), '.claude'), 'settings.json');

function readSettings(file: string): Settings {
  if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Settings;
  } catch {
    throw new Error(`${file} is not plain JSON, so it was left alone`);
  }
}

// Written without the parts that have nothing left in them.
function writeSettings(file: string, settings: Settings): string {
  const out: Settings = { ...settings };
  if (out.env && !Object.keys(out.env).length) delete out.env;
  if (out.hooks && !Object.keys(out.hooks).length) delete out.hooks;
  if (out.permissions?.allow && !out.permissions.allow.length) delete out.permissions.allow;
  if (out.permissions && !Object.keys(out.permissions).length) delete out.permissions;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  return file;
}

function withoutOurs(hooks: Hooks = {}): Hooks {
  const kept: Hooks = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const rest = groups
      .map((g) => ({ ...g, hooks: g.hooks?.filter((h) => !isOurs(h)) }))
      .filter((g) => g.hooks?.length);
    if (rest.length) kept[event] = rest;
  }
  return kept;
}

const allowing = (settings: Settings, add: string[], remove: string[] = []): Settings['permissions'] => ({
  ...settings.permissions,
  allow: [...new Set([...(settings.permissions?.allow ?? []).filter((a) => !remove.includes(a)), ...add])],
});

export function installUser(client: string): string {
  const file = userFile();
  const settings = readSettings(file);
  const hooks = withoutOurs(settings.hooks);
  for (const e of EVENTS)
    (hooks[e.event] ??= []).push({
      ...(e.matcher ? { matcher: e.matcher } : {}),
      // Both named in full: an agent started from the desktop has no shell's PATH, and Python has a "flask" too.
      hooks: [{ type: 'command', command: process.execPath, args: [client, 'hook', e.name, 'user'], timeout: 15 }],
    });
  return writeSettings(file, { ...settings, hooks, permissions: allowing(settings, COMMANDS) });
}

export const codexFile = (env: NodeJS.ProcessEnv = process.env): string =>
  join(env.CODEX_HOME ?? join(env.HOME ?? homedir(), '.codex'), 'hooks.json');

// Codex runs these only once the person has trusted them, with /hooks.
export function installCodex(client: string): string {
  const file = codexFile();
  const settings = readSettings(file);
  const hooks = withoutOurs(settings.hooks);
  for (const e of EVENTS)
    (hooks[e.event] ??= []).push({
      ...(e.matcher ? { matcher: e.event === 'PreToolUse' ? 'apply_patch|Edit|Write' : e.matcher } : {}),
      // Codex takes one command line.
      hooks: [{ type: 'command', command: `"${process.execPath}" "${client}" hook ${e.name} codex`, timeout: 15 }],
    });
  return writeSettings(file, { ...settings, hooks });
}

export function removeCodex(): void {
  const file = codexFile();
  if (!existsSync(file)) return;
  const settings = readSettings(file);
  writeSettings(file, { ...settings, hooks: withoutOurs(settings.hooks) });
}

export function removeUser(): void {
  const file = userFile();
  if (!existsSync(file)) return;
  const settings = readSettings(file);
  writeSettings(file, {
    ...settings,
    hooks: withoutOurs(settings.hooks),
    permissions: allowing(settings, [], COMMANDS),
  });
}

const hooked = (file: string, event?: string): boolean =>
  Object.entries(readSettings(file).hooks ?? {}).some(
    ([name, groups]) => (!event || name === event) && groups.some((g) => g.hooks?.some(isOurs)),
  );
// A clone set up by an earlier client has hooks of its own, which the person's own then leave the work to.
export const hasOwnHooks = (top: string): boolean => hooked(projectFile(top));
export const hasHooks = (top: string): boolean => hasOwnHooks(top) || hooked(userFile());
// Without the hook that tells of the person's message, their answer cannot be told from the agent's.
export const hearsPerson = (top: string): boolean =>
  hooked(userFile(), 'UserPromptSubmit') || hooked(projectFile(top), 'UserPromptSubmit');

// A phase is waited for: in the background, nobody can tell whether the run is still going. Claude Code reads this when a
// session starts, and it holds for every subagent of the project, so it is there only while OpenFlask is on.
const WAIT = { CLAUDE_CODE_FORK_SUBAGENT: '0' };

export const isPrepared = (top: string): boolean =>
  readSettings(projectFile(top)).env?.CLAUDE_CODE_FORK_SUBAGENT === WAIT.CLAUDE_CODE_FORK_SUBAGENT;

export function waitForSubagents(top: string, wait: boolean): void {
  const settings = readSettings(projectFile(top));
  const env: Record<string, string> = { ...settings.env, ...WAIT };
  if (!wait) delete env.CLAUDE_CODE_FORK_SUBAGENT;
  writeSettings(projectFile(top), { ...settings, env });
}

export function writeProject(top: string, client: string, ownStatusLine = false): string {
  const settings = readSettings(projectFile(top));
  // Theirs, where they have one, stays.
  const theirs = ownStatusLine || (settings.statusLine && !ourStatusLine(settings));
  return writeSettings(projectFile(top), {
    ...settings,
    env: { ...settings.env, ...WAIT },
    ...(theirs
      ? {}
      : {
          statusLine: { type: 'command', command: `"${process.execPath}" "${client}" statusline`, refreshInterval: 2 },
        }),
    hooks: withoutOurs(settings.hooks),
    permissions: allowing(settings, FILES, COMMANDS),
  });
}

export function clearProject(top: string): void {
  if (!existsSync(projectFile(top))) return;
  const settings = readSettings(projectFile(top));
  const env = { ...settings.env };
  delete env.CLAUDE_CODE_FORK_SUBAGENT;
  if (ourStatusLine(settings)) delete settings.statusLine;
  writeSettings(projectFile(top), {
    ...settings,
    env,
    hooks: withoutOurs(settings.hooks),
    permissions: allowing(settings, [], [...FILES, ...COMMANDS]),
  });
}

// ---- the projects set up ----

// By repository, so that another clone of one is covered too.
const listFile = (): string => join(dirname(configPath(process.env)), 'projects.json');
export const listed = (): string[] =>
  existsSync(listFile()) ? (JSON.parse(readFileSync(listFile(), 'utf8')) as string[]) : [];
const nameOf = (top: string): string | undefined => {
  const origin = tryGit(top, 'config', '--get', 'remote.origin.url');
  return origin ? remoteRepo(origin)?.toLowerCase() : undefined;
};
const isListed = (top: string): boolean => {
  const name = nameOf(top);
  return Boolean(name && listed().includes(name));
};

export function list(top: string, keep: boolean): void {
  const name = nameOf(top);
  if (!name) return;
  const rest = listed().filter((n) => n !== name);
  mkdirSync(dirname(listFile()), { recursive: true });
  writeFileSync(listFile(), `${JSON.stringify(keep ? [...rest, name].sort() : rest, null, 2)}\n`);
}
