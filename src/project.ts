// The commands that turn OpenFlask on in a clone, and the one its hooks call (auto.ts has what they do).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { status } from './overview';
import { onPath } from './agents';
import { installOpencode, removeOpencode } from './opencode';
import type { RestApi } from './api';
import { capCommand } from './models';
import {
  clearProject,
  hasHooks,
  hasOwnHooks,
  installCodex,
  installUser,
  isOn,
  isPrepared,
  list,
  listed,
  onHook,
  removeCodex,
  removeUser,
  turn,
  userFile,
  waitForSubagents,
  writeProject,
  type HookInput,
} from './auto';
import { readRun, cloneTop, excludeHere, git, ignoreContext, repositoryOf } from './run';
import { cachedStandards, loadStandards } from './standards';
import { installSubagents } from './subagents';

const client = (): string => resolve(__dirname, 'flask.js');

// What the project itself needs, none of it committed.
function prepare(top: string): string {
  if (git(top, 'ls-files', '--', '.claude/settings.local.json'))
    throw new Error('.claude/settings.local.json is committed in this repository, so OpenFlask will not write to it');
  ignoreContext(top);
  excludeHere(top, '.claude/settings.local.json');
  // Where "claude --worktree" puts its folders, which would else read as unsaved work and stop a run.
  excludeHere(top, '.claude/worktrees/');
  // A status line of their own, for all projects or for this one, is not replaced.
  const own = [userFile(), join(top, '.claude', 'settings.json')].some(
    (path) => existsSync(path) && /"statusLine"/.test(readFileSync(path, 'utf8')),
  );
  return writeProject(top, client(), own);
}

async function init(args: string[], api: RestApi, url: string): Promise<void> {
  if (args.includes('--list')) return console.log(listed().join('\n') || 'no project is set up yet: run "flask init"');
  const top = cloneTop(process.cwd());
  if (args.includes('--remove')) {
    list(top, false);
    clearProject(top);
    turn(top, false);
    return console.log('OpenFlask is no longer set up for this project.');
  }
  const { standards } = await loadStandards(api, url, { waitMs: 60_000 });
  const repo = repositoryOf(top, standards);
  const file = prepare(top);
  const hooks = installUser(client());
  const codex = onPath('codex', process.env) ? installCodex(client()) : null;
  const opencode = onPath('opencode', process.env) ? installOpencode(client()) : null;
  installSubagents('claude', standards);
  list(top, true);
  turn(top, true);
  console.log(`OpenFlask is on for ${repo.id}, for Claude Code sessions you start from now on.
Ask for a change as you always do. It is done in phases, each by a subagent, and you see each one start and end.
  pipelines        ${standards.pipelines
    .filter((p) => p.takes === 'task')
    .map((p) => p.id)
    .join(', ')}
  check command    ${repo.checkCommand || '(none is set for this repository)'}
  protected files  ${repo.protectedPaths.join(', ') || '(none)'}
It runs on this machine, on a branch of its own, and opens a pull request when it ends ready.
The hooks are in ${hooks}, for all your projects, and do nothing where OpenFlask is not set up.
This project's own settings are in ${file}, which is not committed. Pause it here with "flask off".`);
  if (opencode) console.log(`OpenCode: a plugin was added in ${opencode}.`);
  if (codex)
    console.log(
      `Codex: hooks added to ${codex}. It runs them only once you trust them: start "codex" here and type /hooks.`,
    );
}

function uninstall(): void {
  removeUser();
  removeCodex();
  removeOpencode();
  try {
    const top = cloneTop(process.cwd());
    clearProject(top);
  } catch {
    // Not in a clone: there is no project's part to take out.
  }
  console.log('The hooks are out of your Claude Code settings, so OpenFlask no longer acts in any project.');
}

function turnHere(on: boolean): void {
  const top = cloneTop(process.cwd());
  if (on && !hasHooks(top)) throw new Error('not set up yet: run "flask init"');
  turn(top, on);
  if (on) prepare(top);
  else waitForSubagents(top, false);
  console.log(`OpenFlask is ${on ? 'on' : 'off'} in this clone, for Claude Code sessions you start from now on.`);
}

function cap(args: string[], url: string): void {
  const caps = capCommand(args);
  const standards = cachedStandards(url)?.standards;
  // The subagents say what they run on, so they are written again.
  if (args.length && standards) installSubagents('claude', standards);
  const set = Object.entries(caps).map(([what, level]) => `  ${what.padEnd(10)} ${level}`);
  console.log(
    set.length
      ? `Phases run here go no higher than:\n${set.join('\n')}`
      : 'No cap: phases run here on what OpenFlask asks for.',
  );
}

// Called by Claude Code, with what happened on stdin. Whatever goes wrong here must not get in the way of the person's work, so
// it is told and the agent goes on.
async function answerHook(event: string, from: string | undefined, api: RestApi, url: string): Promise<void> {
  let top: string;
  try {
    // The person's own hooks run everywhere, so where there is nothing to do they say nothing.
    top = cloneTop(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
    if (!isOn(top) || (from === 'user' && hasOwnHooks(top))) return;
  } catch {
    return;
  }
  try {
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}') as HookInput;
    const standards =
      event === 'session-start' ? (await loadStandards(api, url)).standards : cachedStandards(url)?.standards;
    if (!standards) return;
    // What a phase runs on may have changed with them.
    const host = from === 'codex' || from === 'opencode' ? from : 'claude';
    if (event === 'session-start' && host === 'claude') installSubagents('claude', standards);
    const answer = onHook(event, top, input, standards, host);
    // Another clone of a project that is set up: its own part is written now, and counts from the next session.
    if (event === 'session-start' && host === 'claude' && !isPrepared(top)) prepare(top);
    if (answer) console.log(JSON.stringify(answer));
  } catch (e) {
    console.log(JSON.stringify({ systemMessage: `flask: did not run (${(e as Error).message.split('\n')[0]})` }));
  }
}

// Claude Code runs this every few seconds. It only reads, and says nothing when there is nothing to say.
function statusLine(): void {
  try {
    const top = cloneTop(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
    const run = isOn(top) ? readRun(top) : null;
    console.log(run ? status(run) : isOn(top) ? 'OpenFlask is on' : '');
  } catch {
    console.log('');
  }
}

// Whether it was one of these commands, now done.
export async function projectCommand(command: string, args: string[], api: RestApi, url: string): Promise<boolean> {
  if (command === 'init') await init(args, api, url);
  else if (command === 'uninstall') uninstall();
  else if (command === 'cap') cap(args, url);
  else if (command === 'statusline') statusLine();
  else if (command === 'on' || command === 'off') turnHere(command === 'on');
  else if (command === 'hook') await answerHook(args[0] ?? '', args[1], api, url);
  else return false;
  return true;
}
