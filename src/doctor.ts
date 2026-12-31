// `flask doctor`: what is set up and what is missing, for a person or the agent helping them.
// `flask setup`: connects OpenFlask to the coding agents on this computer.
import type { Standards } from './standards';
import { installSubagents } from './subagents';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { AGENTS, AGENT_IDS, hasSkill, linkSkill, onPath, type Agent } from './agents';
import { RestApi } from './api';
import { removeHooks } from './hooks';
import { configPath, loadConfig } from './config';

export interface Check {
  id: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

export interface Report {
  ok: boolean;
  checks: Check[];
  agents: Array<{ id: string; name: string; installed: boolean; connected: boolean | null; skill: boolean }>;
}

const NODE_MAJOR = 22;

// Whether `flask` in a shell is this copy of it.
function commandCheck(env: NodeJS.ProcessEnv): Check {
  const found = onPath('flask', env);
  if (!found)
    return {
      id: 'command',
      ok: false,
      detail: '"flask" is not on your PATH',
      fix: 'run "npm link" in the openflask-client folder (see the README for a permissions error)',
    };
  const same = realpathSync(found) === realpathSync(resolve(__dirname, 'flask.js'));
  return same
    ? { id: 'command', ok: true, detail: found }
    : {
        id: 'command',
        ok: false,
        detail: `${found} is a different "flask"`,
        fix: 'remove it, or run "npm link" in the openflask-client folder',
      };
}

async function serverChecks(env: NodeJS.ProcessEnv): Promise<Check[]> {
  const config = loadConfig(env);
  const login = 'run "flask setup <your company\'s OpenFlask address>" and sign in in the browser it opens';
  if (!config.url) {
    return [{ id: 'login', ok: false, detail: `not logged in (nothing in ${configPath(env)})`, fix: login }];
  }
  const api = new RestApi(config.url, config.token);
  try {
    const me = (await api.me()) as { email?: string } | null;
    const projects = (await api.projects()) as unknown[];
    return [
      { id: 'login', ok: true, detail: `${config.url}${me?.email ? ` as ${me.email}` : ''}` },
      projects.length
        ? { id: 'projects', ok: true, detail: `${projects.length} you can work on` }
        : {
            id: 'projects',
            ok: false,
            detail: 'none you may work on',
            fix: 'ask for access to a repository on its host (GitHub), and check your account is linked in the dashboard',
          },
    ];
  } catch (e) {
    return [{ id: 'login', ok: false, detail: `${config.url}: ${(e as Error).message}`, fix: login }];
  }
}

export async function doctor(env: NodeJS.ProcessEnv = process.env): Promise<Report> {
  const node = Number(process.versions.node.split('.')[0]);
  const checks: Check[] = [
    {
      id: 'node',
      ok: node >= NODE_MAJOR,
      detail: `Node ${process.versions.node}`,
      ...(node >= NODE_MAJOR ? {} : { fix: `install Node ${NODE_MAJOR} or newer` }),
    },
    onPath('git', env)
      ? { id: 'git', ok: true, detail: 'found' }
      : { id: 'git', ok: false, detail: 'not found', fix: 'install git' },
    commandCheck(env),
    ...(await serverChecks(env)),
  ];
  const agents = AGENTS.map((a) => {
    const installed = a.installed(env);
    return {
      id: a.id,
      name: a.name,
      installed,
      connected: installed ? a.connected(env) : false,
      skill: installed && hasSkill(a, env),
    };
  });
  const found = agents.filter((a) => a.installed);
  if (found.length) {
    const ready = found.filter((a) => a.connected && a.skill);
    checks.push(
      ready.length === found.length
        ? { id: 'agents', ok: true, detail: `connected: ${ready.map((a) => a.name).join(', ')}` }
        : {
            id: 'agents',
            ok: false,
            detail: `not connected: ${found
              .filter((a) => !ready.includes(a))
              .map((a) => a.name)
              .join(', ')}`,
            fix: 'run "flask setup", or "flask setup <agent>" for only the ones you use',
          },
    );
  }
  return { ok: checks.every((c) => c.ok), checks, agents };
}

export const describe = (report: Report): string =>
  [
    ...report.checks.map(
      (c) =>
        `${c.ok ? 'ok     ' : 'MISSING'} ${c.id.padEnd(9)} ${c.detail}${c.fix ? `\n${' '.repeat(18)}-> ${c.fix}` : ''}`,
    ),
    report.ok ? '\nEverything is set up.' : '',
  ]
    .join('\n')
    .trimEnd();

export interface SetupResult {
  agent: string;
  ok: boolean;
  detail: string;
}

// Connects the named agents, or all that are installed. An existing "flask" server is kept as it is.
export function setup(
  names: string[],
  env: NodeJS.ProcessEnv = process.env,
  options: { standards?: Standards | null } = {},
): SetupResult[] {
  const unknown = names.filter((n) => !(AGENT_IDS as readonly string[]).includes(n));
  if (unknown.length) throw new Error(`unknown agent "${unknown[0]}" (one of: ${AGENT_IDS.join(', ')})`);
  const command = commandCheck(env);
  // Agents start "flask" by that name.
  if (!command.ok) throw new Error(`${command.detail}; ${command.fix}`);
  const chosen: Agent[] = AGENTS.filter((a) => (names.length ? names.includes(a.id) : a.installed(env)));
  return chosen.map((a) => {
    try {
      const before = a.connected(env);
      if (before === null) throw new Error('its settings could not be read, so nothing was changed');
      if (!before) a.connect(env);
      const skill = linkSkill(a, env);
      // The progress hooks of the way of working that is gone.
      const progress = removeHooks(a.id, env) === 'removed' ? ', old progress hooks removed' : '';
      // Subagents for the steps of a local run that need a fresh context, from the standards kept here.
      const subs = options.standards ? installSubagents(a.id, options.standards, env) : null;
      const agents = !options.standards
        ? ', no OpenFlask subagents yet (they need the pipelines: run "flask standards refresh")'
        : subs
          ? `, OpenFlask subagents ${subs.written ? `written (${subs.written})` : 'up to date'}${subs.skipped.length ? `, left alone: ${subs.skipped.join(', ')}` : ''}`
          : ', no subagents in this agent (fresh steps run in the main conversation)';
      return {
        agent: a.name,
        ok: true,
        detail: `${before ? 'already connected' : 'connected'}, skill ${skill === 'linked' ? 'installed' : 'already there'}${progress}${agents}`,
      };
    } catch (e) {
      return { agent: a.name, ok: false, detail: (e as Error).message };
    }
  });
}

// After new standards: the subagents of the agents that are connected, a line for each.
export function refreshSubagents(standards: Standards, env: NodeJS.ProcessEnv = process.env): string[] {
  return AGENTS.filter((a) => a.installed(env) && a.connected(env)).flatMap((a) => {
    const subs = installSubagents(a.id, standards, env);
    if (!subs) return [];
    const kept = subs.skipped.length ? `, left alone: ${subs.skipped.join(', ')}` : '';
    return [`${a.name}: subagents ${subs.written ? `updated (${subs.written})` : 'up to date'}${kept}`];
  });
}
