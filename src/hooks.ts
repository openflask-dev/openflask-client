// Takes out the progress hooks earlier versions of "flask setup" installed, which reported on a step a person
// held while OpenFlask waited. That way of working is gone (steps run on your machine with flask run), so setup
// removes what it once added and leaves everything else in the agent's settings as it is.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentId } from './agents';

export type HookResult = 'removed' | 'none';

const home = (env: NodeJS.ProcessEnv): string => env.HOME ?? homedir();
const ours = (line: unknown): boolean => typeof line === 'string' && /flask(\.js)?"? report$/.test(line);
type Entry = { command?: string; hooks?: Array<{ command?: string }> };

function unmerge(file: string): HookResult {
  if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) return 'none';
  let settings: Record<string, unknown>;
  try {
    settings = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    // Not plain JSON: nothing of ours can be told apart for certain, so it is left alone.
    return 'none';
  }
  const hooks = settings.hooks as Record<string, Entry[]> | undefined;
  if (!hooks || typeof hooks !== 'object') return 'none';
  let changed = false;
  const kept: Record<string, Entry[]> = {};
  for (const [event, list] of Object.entries(hooks)) {
    const rest = Array.isArray(list)
      ? list.filter((e) => !(ours(e.command) || e.hooks?.some((h) => ours(h.command))))
      : list;
    if (Array.isArray(list) && rest.length !== list.length) changed = true;
    if (!Array.isArray(rest) || rest.length) kept[event] = rest;
  }
  if (!changed) return 'none';
  const { hooks: _gone, ...others } = settings;
  writeFileSync(file, `${JSON.stringify(Object.keys(kept).length ? { ...others, hooks: kept } : others, null, 2)}\n`);
  return 'removed';
}

export function removeHooks(agent: AgentId, env: NodeJS.ProcessEnv): HookResult {
  switch (agent) {
    case 'claude':
      return unmerge(join(env.CLAUDE_CONFIG_DIR ?? join(home(env), '.claude'), 'settings.json'));
    case 'codex':
      return unmerge(join(env.CODEX_HOME ?? join(home(env), '.codex'), 'hooks.json'));
    case 'cursor':
      return unmerge(join(home(env), '.cursor', 'hooks.json'));
    case 'opencode': {
      const plugin = join(env.XDG_CONFIG_HOME ?? join(home(env), '.config'), 'opencode', 'plugins', 'flask.js');
      if (!existsSync(plugin) || !readFileSync(plugin, 'utf8').includes('Written by "flask setup"')) return 'none';
      rmSync(plugin);
      return 'removed';
    }
  }
}
