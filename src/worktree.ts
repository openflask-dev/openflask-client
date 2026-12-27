// "flask worktree": a session in a Git worktree made by the coding agent's own feature, so OpenFlask sets no layout of
// its own. What an agent can do is read from its help, so one that gains the flag is used with no change here.
import { execFileSync, spawnSync } from 'node:child_process';
import { onPath, type AgentId } from './agents';
import { cloneTop, git } from './run';

// Cursor is left out until its worktrees have been seen to work.
const AGENTS = ['claude', 'codex', 'opencode'] as const satisfies readonly AgentId[];

export interface Support {
  // Takes a name, and whether it is written --worktree=name.
  named: boolean;
  joined: boolean;
  // Only its "run" command has the flag: that makes the worktree, and a session is then opened in it.
  run?: boolean;
}

// Whether the help lists --worktree, and how it takes a name.
export function supportIn(help: string): Support | null {
  const flag = /(?:^|[\s,])--worktree\b(?:, +-\w\b)?( ?[[<]=?)?/m.exec(help);
  return flag ? { named: Boolean(flag[1]), joined: Boolean(flag[1]?.endsWith('=')) } : null;
}

interface Found {
  agent: AgentId;
  path: string;
  support: Support | null;
}

function helpOf(path: string, args: string[]): string {
  try {
    return execFileSync(path, [...args, '--help'], { stdio: 'pipe', timeout: 15_000 }).toString();
  } catch {
    // One that cannot say what it does is taken not to do this.
    return '';
  }
}

function installed(env: NodeJS.ProcessEnv): Found[] {
  return AGENTS.flatMap((agent) => {
    const path = onPath(agent, env);
    if (!path) return [];
    const ofRun = (): Support | null => {
      const found = supportIn(helpOf(path, ['run']));
      return found && { ...found, run: true };
    };
    return [{ agent, path, support: supportIn(helpOf(path, [])) ?? ofRun() }];
  });
}

export function chooseAgent(found: Found[], wanted?: string): Found {
  const able = found.filter((f) => f.support);
  const names = able.map((f) => f.agent).join(', ') || 'none here';
  if (wanted) {
    const one = found.find((f) => f.agent === wanted);
    if (!one) throw new Error(`"${wanted}" is not installed (with worktrees of its own: ${names})`);
    if (!one.support) throw new Error(`${wanted} lists no --worktree of its own (those that do: ${names})`);
    return one;
  }
  if (able.length === 1) return able[0];
  throw new Error(
    able.length
      ? `say which agent: flask worktree --agent <${able.map((f) => f.agent).join('|')}>`
      : 'no coding agent installed here makes worktrees of its own',
  );
}

const withName = (support: Support, name?: string): string[] =>
  name && support.named ? (support.joined ? [`--worktree=${name}`] : ['--worktree', name]) : ['--worktree'];

// What a session in a new worktree is started with, for an agent whose own command does both.
export const argsFor = (support: Support, name?: string, task?: string): string[] => [
  ...withName(support, name),
  ...(task ? [task] : []),
];

const worktreesOf = (top: string): string[] =>
  git(top, 'worktree', 'list', '--porcelain')
    .split('\n')
    .filter((l) => l.startsWith('worktree '))
    .map((l) => l.slice('worktree '.length));

// One whose "run" alone has the flag: it is given next to nothing to do, to make the worktree, and its session is then
// opened in the folder that appeared.
function openAfterRun(top: string, chosen: Found, name: string | undefined, task: string | undefined): number {
  const before = worktreesOf(top);
  console.log(`Making a worktree with ${chosen.agent}…`);
  const made = spawnSync(
    chosen.path,
    ['run', ...withName(chosen.support!, name), 'Reply with the single word: ready'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
  const folder = worktreesOf(top).find((w) => !before.includes(w));
  if (made.status !== 0 || !folder) throw new Error(`${chosen.agent} made no worktree`);
  console.log(folder);
  return spawnSync(chosen.path, [folder, ...(task ? ['--prompt', task] : [])], { stdio: 'inherit' }).status ?? 1;
}

const quoted = (arg: string): string => (/^[\w=.-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`);

export function worktree(opts: { name?: string; agent?: string; task?: string }, env: NodeJS.ProcessEnv): void {
  const { name, agent, task } = opts;
  const top = cloneTop(process.cwd());
  // Inside Claude Code a second one is not started: the session moves, with its own tool.
  if (env.CLAUDECODE && (!agent || agent === 'claude')) {
    console.log(
      `Move this session into a new worktree with your EnterWorktree tool${name ? `, named "${name}"` : ''}. Then ${task ? `do this there: ${task}` : 'carry on there.'}`,
    );
    return;
  }
  const chosen = chooseAgent(installed(env), agent);
  const support = chosen.support!;
  if (name && !support.named) console.log(`${chosen.agent} names its worktrees itself: "${name}" is left out`);
  // An agent's own shell has no terminal to give a new session.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const again = ['flask', 'worktree', ...(name ? [name] : []), '--agent', chosen.agent];
    console.log(
      `In a terminal of your own, run: ${[...again, ...(task ? ['--task', task] : [])].map(quoted).join(' ')}`,
    );
    return;
  }
  process.exitCode = support.run
    ? openAfterRun(top, chosen, name, task)
    : (spawnSync(chosen.path, argsFor(support, name, task), { stdio: 'inherit' }).status ?? 1);
}
