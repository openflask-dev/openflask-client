// Installs the hooks that report progress on a step you hold. Each agent's own settings are added to,
// never replaced, and a file that cannot be read for certain is left alone.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { AgentId } from './agents';

export type HookResult = 'added' | 'present';

const home = (env: NodeJS.ProcessEnv): string => env.HOME ?? homedir();
const cli = (): string => resolve(__dirname, 'faber.js');
// Agents are often started without the shell's PATH: both files are named in full.
const command = (): string => `"${process.execPath}" "${cli()}" report`;
const ours = (line: unknown): boolean => typeof line === 'string' && /faber(\.js)?"? report$/.test(line);

function readSettings(file: string): Record<string, unknown> {
  if (!existsSync(file) || !readFileSync(file, 'utf8').trim()) return {};
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch {
    throw new Error(`${file} is not plain JSON, so no progress hooks were added to it`);
  }
}

function write(file: string, text: string): HookResult {
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return 'present';
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return 'added';
}

type Entry = { command?: string; hooks?: Array<{ command?: string }> };

// Puts one entry of ours under each event, replacing an earlier one of ours (a moved clone).
function merge(file: string, events: string[], entry: (event: string) => object, top: Record<string, unknown> = {}): HookResult {
  const settings = readSettings(file);
  const hooks = { ...(settings.hooks as Record<string, Entry[]> | undefined) };
  let changed = false;
  for (const event of events) {
    const list = Array.isArray(hooks[event]) ? hooks[event] : [];
    const mine = list.filter((e) => ours(e.command) || e.hooks?.some((h) => ours(h.command)));
    const wanted = entry(event);
    if (mine.length === 1 && JSON.stringify(mine[0]) === JSON.stringify(wanted)) continue;
    hooks[event] = [...list.filter((e) => !mine.includes(e)), wanted as Entry];
    changed = true;
  }
  if (!changed) return 'present';
  return write(file, `${JSON.stringify({ ...top, ...settings, hooks }, null, 2)}\n`);
}

const grouped = (event: string) => ({ ...(event === 'PostToolUse' ? { matcher: '.*' } : {}), hooks: [{ type: 'command', command: command(), timeout: 10 }] });

// OpenCode takes a plugin instead. It needs no imports: a plugin is an id and a setup function.
export const opencodePlugin = (): string => `// Written by "faber setup": reports progress on a step of a Faber job held in this folder.
import { spawn } from 'node:child_process';

export default {
  id: 'faber-progress',
  async setup(ctx) {
    const directory = ctx.location?.directory;
    if (!directory) return;
    const report = (event) => {
      try {
        const child = spawn(${JSON.stringify(process.execPath)}, [${JSON.stringify(cli())}, 'report'], { cwd: directory, stdio: ['pipe', 'ignore', 'ignore'] });
        child.on('error', () => {});
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify({ ...event, cwd: directory }));
      } catch {}
    };
    await ctx.tool.hook('execute.after', (e) => {
      report({ hook: 'tool', tool_name: e.tool, tool_input: e.input });
    });
    await ctx.session.hook('prompt', (e) => {
      report({ hook: 'prompt', prompt: e.prompt?.text });
    });
    await ctx.session.hook('experimental.idle', async (e) => {
      let reply;
      try {
        const messages = await ctx.session.context({ sessionID: e.sessionID });
        const last = [...(messages?.data ?? messages ?? [])].reverse().find((m) => m.type === 'assistant');
        reply = (last?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\\n');
      } catch {}
      report({ hook: 'idle', reply });
    });
  },
};
`;

export function installHooks(agent: AgentId, env: NodeJS.ProcessEnv): HookResult {
  switch (agent) {
    case 'claude':
      return merge(join(env.CLAUDE_CONFIG_DIR ?? join(home(env), '.claude'), 'settings.json'), ['PostToolUse', 'UserPromptSubmit', 'Stop', 'SessionEnd'], grouped);
    case 'codex':
      return merge(join(env.CODEX_HOME ?? join(home(env), '.codex'), 'hooks.json'), ['PostToolUse', 'UserPromptSubmit', 'Stop'], grouped);
    case 'cursor':
      return merge(join(home(env), '.cursor', 'hooks.json'), ['afterFileEdit', 'postToolUse', 'beforeSubmitPrompt', 'afterAgentResponse', 'stop'], () => ({ command: command(), timeout: 10 }), { version: 1 });
    case 'opencode':
      return write(join(env.XDG_CONFIG_HOME ?? join(home(env), '.config'), 'opencode', 'plugins', 'faber.js'), opencodePlugin());
  }
}
