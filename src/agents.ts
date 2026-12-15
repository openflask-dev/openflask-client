// The coding agents OpenFlask can be connected to: where each keeps its MCP servers and skills.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

export const AGENT_IDS = ['opencode', 'claude', 'codex', 'cursor'] as const;
export type AgentId = (typeof AGENT_IDS)[number];

export interface Agent {
  id: AgentId;
  name: string;
  installed(env: NodeJS.ProcessEnv): boolean;
  // Whether it already has an MCP server called "flask"; null when its settings cannot be read.
  connected(env: NodeJS.ProcessEnv): boolean | null;
  connect(env: NodeJS.ProcessEnv): void;
  // The user-wide folder this agent reads skills from.
  skills(env: NodeJS.ProcessEnv): string;
}

const home = (env: NodeJS.ProcessEnv): string => env.HOME ?? homedir();

export function onPath(command: string, env: NodeJS.ProcessEnv): string | null {
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    if (dir && existsSync(join(dir, command))) return join(dir, command);
  }
  return null;
}

// JSON that may hold comments and trailing commas, as agents' settings files do.
export function parseJsonc(text: string): unknown {
  const bare = text.replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string) => string ?? '');
  return JSON.parse(bare.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string) => string ?? ''));
}

// What `read` finds in the first of the files that exists: false when there is none.
function inFile(files: string[], read: (text: string) => boolean): boolean | null {
  const file = files.find((f) => existsSync(f));
  if (!file) return false;
  try {
    return read(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

type Servers = Record<string, unknown> | undefined;

const run = (env: NodeJS.ProcessEnv, command: string, args: string[]): void => {
  try {
    execFileSync(command, args, { env, stdio: 'pipe', timeout: 60_000 });
  } catch (e) {
    const said = (e as { stderr?: Buffer }).stderr?.toString().trim();
    throw new Error(`"${command} ${args.join(' ')}" failed: ${said || (e as Error).message}`);
  }
};

const claudeSkills = (env: NodeJS.ProcessEnv): string =>
  join(env.CLAUDE_CONFIG_DIR ?? join(home(env), '.claude'), 'skills');
// Read by OpenCode, Codex and Cursor alike.
const sharedSkills = (env: NodeJS.ProcessEnv): string => join(home(env), '.agents', 'skills');
const cursorConfig = (env: NodeJS.ProcessEnv): string => join(home(env), '.cursor', 'mcp.json');
// Cursor is often started from the desktop, without the shell's PATH: name both files in full.
const cursorServer = () => ({
  type: 'stdio',
  command: process.execPath,
  args: [resolve(__dirname, 'flask.js'), 'mcp'],
});

export const AGENTS: Agent[] = [
  {
    id: 'opencode',
    name: 'OpenCode',
    installed: (env) => onPath('opencode', env) !== null,
    connected: (env) => {
      const dir = join(env.XDG_CONFIG_HOME ?? join(home(env), '.config'), 'opencode');
      return inFile([join(dir, 'opencode.json'), join(dir, 'opencode.jsonc')], (text) => {
        const mcp = (parseJsonc(text) as { mcp?: Record<string, unknown> }).mcp;
        return Boolean((mcp?.servers as Servers)?.flask ?? mcp?.flask);
      });
    },
    connect: (env) => run(env, 'opencode', ['mcp', 'add', 'flask', '--global', '--', 'flask', 'mcp']),
    skills: sharedSkills,
  },
  {
    id: 'claude',
    name: 'Claude Code',
    installed: (env) => onPath('claude', env) !== null,
    connected: (env) =>
      inFile([join(env.CLAUDE_CONFIG_DIR ?? home(env), '.claude.json')], (text) =>
        Boolean((JSON.parse(text) as { mcpServers?: Servers }).mcpServers?.flask),
      ),
    connect: (env) => run(env, 'claude', ['mcp', 'add', '--scope', 'user', 'flask', '--', 'flask', 'mcp']),
    skills: claudeSkills,
  },
  {
    id: 'codex',
    name: 'Codex',
    installed: (env) => onPath('codex', env) !== null,
    connected: (env) =>
      inFile([join(env.CODEX_HOME ?? join(home(env), '.codex'), 'config.toml')], (text) =>
        /^\s*\[mcp_servers\.(flask|"flask")\]/m.test(text),
      ),
    connect: (env) => run(env, 'codex', ['mcp', 'add', 'flask', '--', 'flask', 'mcp']),
    skills: sharedSkills,
  },
  {
    id: 'cursor',
    name: 'Cursor',
    // The editor is not always on PATH; its settings folder is.
    installed: (env) =>
      onPath('cursor', env) !== null || onPath('cursor-agent', env) !== null || existsSync(join(home(env), '.cursor')),
    connected: (env) =>
      inFile([cursorConfig(env)], (text) => Boolean((parseJsonc(text) as { mcpServers?: Servers }).mcpServers?.flask)),
    // Cursor has no command for this, so its settings file is edited: only strict JSON, so that
    // nothing of the person's (comments included) can be lost.
    connect: (env) => {
      const file = cursorConfig(env);
      let settings: { mcpServers?: Record<string, unknown> } = {};
      if (existsSync(file) && readFileSync(file, 'utf8').trim()) {
        try {
          settings = JSON.parse(readFileSync(file, 'utf8'));
        } catch {
          throw new Error(
            `${file} is not plain JSON, so it was left alone. Add under "mcpServers": "flask": ${JSON.stringify(cursorServer())}`,
          );
        }
      }
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(
        file,
        `${JSON.stringify({ ...settings, mcpServers: { ...settings.mcpServers, flask: cursorServer() } }, null, 2)}\n`,
      );
    },
    skills: sharedSkills,
  },
];

// The skill in this clone. It is linked, not copied, so that updating the clone updates it.
export const skillSource = (): string => resolve(__dirname, '..', 'skills', 'flask');

export const hasSkill = (agent: Agent, env: NodeJS.ProcessEnv): boolean =>
  existsSync(join(agent.skills(env), 'flask', 'SKILL.md'));

export function linkSkill(agent: Agent, env: NodeJS.ProcessEnv, source = skillSource()): 'linked' | 'present' {
  const target = join(agent.skills(env), 'flask');
  const there = lstatSync(target, { throwIfNoEntry: false });
  if (there) {
    if (existsSync(target) && realpathSync(target) === realpathSync(source)) return 'present';
    // A link into a clone that has since moved or gone is ours to replace; anything else is not.
    if (!there.isSymbolicLink() || existsSync(target))
      throw new Error(
        `${target} already exists and is something else (${there.isSymbolicLink() ? readlinkSync(target) : 'not a link'}): left alone`,
      );
    rmSync(target);
  }
  mkdirSync(dirname(target), { recursive: true });
  symlinkSync(source, target, 'dir');
  return 'linked';
}
