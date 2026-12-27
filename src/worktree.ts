// "flask worktree": a session in a Git worktree made by the coding agent's own feature, so OpenFlask sets no layout of
// its own. What an agent can do is read from its help, so one that gains the flag is used with no change here.
import { execFileSync, spawnSync } from 'node:child_process';
import { onPath, type AgentId } from './agents';
import { cloneTop } from './run';

const COMMANDS: Record<AgentId, string[]> = {
  claude: ['claude'],
  codex: ['codex'],
  cursor: ['cursor-agent'],
  opencode: ['opencode'],
};

export interface Support {
  // Takes a name, and whether it is written --worktree=name.
  named: boolean;
  joined: boolean;
  // Only its "run" command has the flag, which starts on a task given with it.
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
  return Object.entries(COMMANDS).flatMap(([agent, names]) => {
    const path = names.map((n) => onPath(n, env)).find(Boolean);
    if (!path) return [];
    const ofRun = (): Support | null => {
      const found = supportIn(helpOf(path, ['run']));
      return found && { ...found, run: true };
    };
    return [{ agent: agent as AgentId, path, support: supportIn(helpOf(path, [])) ?? ofRun() }];
  });
}

// What the agent is started with.
export function argsFor(agent: AgentId, support: Support, name?: string, task?: string): string[] {
  if (support.run && !task) throw new Error(`${agent} starts a worktree only with a task: add --task "<what to do>"`);
  const flag =
    name && support.named ? (support.joined ? [`--worktree=${name}`] : ['--worktree', name]) : ['--worktree'];
  return [...(support.run ? ['run'] : []), ...flag, ...(task ? [task] : [])];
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

export function worktree(opts: { name?: string; agent?: string; task?: string }, env: NodeJS.ProcessEnv): void {
  const { name, agent, task } = opts;
  cloneTop(process.cwd());
  // Inside Claude Code a second one is not started: the session moves, with its own tool.
  if (env.CLAUDECODE && (!agent || agent === 'claude')) {
    console.log(
      `Move this session into a new worktree with your EnterWorktree tool${name ? `, named "${name}"` : ''}. Then ${task ? `do this there: ${task}` : 'carry on there.'}`,
    );
    return;
  }
  const chosen = chooseAgent(installed(env), agent);
  const support = chosen.support!;
  const args = argsFor(chosen.agent, support, name, task);
  if (name && !support.named) console.log(`${chosen.agent} names its worktrees itself: "${name}" is left out`);
  const command = [chosen.agent === 'cursor' ? 'cursor-agent' : chosen.agent, ...args]
    .map((a) => (/^[\w=.-]+$/.test(a) ? a : `'${a.replaceAll("'", `'\\''`)}'`))
    .join(' ');
  // An agent's own shell has no terminal to give a new session.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.log(`In a terminal of your own, run: ${command}`);
    return;
  }
  const ran = spawnSync(chosen.path, args, { stdio: 'inherit' });
  process.exitCode = ran.status ?? 1;
}
