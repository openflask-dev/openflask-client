// The commands that turn OpenFlask on in a clone, and the one its hooks call (auto.ts has what they do).
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { status } from './overview';
import type { RestApi } from './api';
import { capCommand } from './models';
import { hasHooks, isOn, onHook, turn, writeHooks, waitForSubagents, type HookInput } from './auto';
import { readRun, cloneTop, excludeHere, ignoreContext, repositoryOf } from './run';
import { cachedStandards, loadStandards } from './standards';
import { installSubagents } from './subagents';

async function init(api: RestApi, url: string): Promise<void> {
  const top = cloneTop(process.cwd());
  const { standards } = await loadStandards(api, url, { waitMs: 60_000 });
  const repo = repositoryOf(top, standards);
  ignoreContext(top);
  excludeHere(top, '.claude/settings.local.json');
  // A status line of their own, for all projects or for this one, is not replaced.
  const own = [
    join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'settings.json'),
    join(top, '.claude', 'settings.json'),
  ].some((path) => existsSync(path) && /"statusLine"/.test(readFileSync(path, 'utf8')));
  const file = writeHooks(top, resolve(__dirname, 'flask.js'), own);
  installSubagents('claude', standards);
  turn(top, true);
  console.log(`OpenFlask is on in this clone (${repo.id}), for Claude Code sessions you start from now on.
Ask for a change as you always do. It is done in phases, each by a subagent, and you see each one start and end.
  pipelines        ${standards.pipelines
    .filter((p) => p.takes === 'task')
    .map((p) => p.id)
    .join(', ')}
  check command    ${repo.checkCommand || '(none is set for this repository)'}
  protected files  ${repo.protectedPaths.join(', ') || '(none)'}
It runs on this machine, on a branch of its own, and opens a pull request only when you say so.
Written to ${file}, which git ignores here. Pause it with "flask off".`);
}

function turnHere(on: boolean): void {
  const top = cloneTop(process.cwd());
  if (on && !hasHooks(top)) throw new Error('not set up in this clone yet: run "flask init"');
  turn(top, on);
  if (hasHooks(top)) waitForSubagents(top, on);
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
async function answerHook(event: string, api: RestApi, url: string): Promise<void> {
  try {
    const top = cloneTop(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
    if (!isOn(top)) return;
    const input = JSON.parse(readFileSync(0, 'utf8') || '{}') as HookInput;
    const standards =
      event === 'session-start' ? (await loadStandards(api, url)).standards : cachedStandards(url)?.standards;
    if (!standards) return;
    // What a phase runs on may have changed with them.
    if (event === 'session-start') installSubagents('claude', standards);
    const answer = onHook(event, top, input, standards);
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
  if (command === 'init') await init(api, url);
  else if (command === 'cap') cap(args, url);
  else if (command === 'statusline') statusLine();
  else if (command === 'on' || command === 'off') turnHere(command === 'on');
  else if (command === 'hook') await answerHook(args[0] ?? '', api, url);
  else return false;
  return true;
}
