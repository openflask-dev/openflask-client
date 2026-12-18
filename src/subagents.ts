// One subagent per OpenFlask agent, in the person's own harness, for the steps of a local run that need a fresh context
// (a review, say). Written from the standards kept on this machine, so they follow the company's agents.
// Claude Code and OpenCode have subagents; in Codex and Cursor those steps run in the main conversation.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentId } from './agents';
import { subagentName } from './run';
import type { Standards } from './standards';

const home = (env: NodeJS.ProcessEnv): string => env.HOME ?? homedir();

function folder(agent: AgentId, env: NodeJS.ProcessEnv): string | null {
  if (agent === 'claude') return join(env.CLAUDE_CONFIG_DIR ?? join(home(env), '.claude'), 'agents');
  if (agent === 'opencode') return join(env.XDG_CONFIG_HOME ?? join(home(env), '.config'), 'opencode', 'agent');
  return null;
}

const MARK = '<!-- written by "flask setup" from the company\'s standards; it is replaced when they change -->';

function file(agent: AgentId, flaskAgent: Standards['agents'][number]): string {
  const name = subagentName(flaskAgent.id);
  const description = `OpenFlask's ${flaskAgent.label.toLowerCase()} (${flaskAgent.description || flaskAgent.id}). Use it for a step of an OpenFlask pipeline run on this machine when "flask next" says to run the step with ${name}.`;
  const front =
    agent === 'claude'
      ? `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\n---`
      : `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\n---`;
  return `${front}\n${MARK}\n\nYou are OpenFlask's ${flaskAgent.label.toLowerCase()}, running one step of an OpenFlask pipeline on the person's machine. The step is written in .flask-run/STEP.md in the clone you are given: read it and do exactly that step, nothing more. When it is done, run the "flask done" command it ends with, and say in your reply what you did and which outcome you gave.\n\n${flaskAgent.instructions}\n`;
}

export type SubagentResult = { written: number; unchanged: number; skipped: string[] } | null;

// Writes or updates the subagents; a file of the same name that is not ours is left alone. Null where the
// harness has no subagents.
export function installSubagents(
  agent: AgentId,
  standards: Standards,
  env: NodeJS.ProcessEnv = process.env,
): SubagentResult {
  const dir = folder(agent, env);
  if (!dir) return null;
  mkdirSync(dir, { recursive: true });
  const out = { written: 0, unchanged: 0, skipped: [] as string[] };
  for (const flaskAgent of standards.agents) {
    const path = join(dir, `${subagentName(flaskAgent.id)}.md`);
    const text = file(agent, flaskAgent);
    if (existsSync(path)) {
      const there = readFileSync(path, 'utf8');
      if (there === text) {
        out.unchanged++;
        continue;
      }
      if (!there.includes(MARK)) {
        out.skipped.push(path);
        continue;
      }
    }
    writeFileSync(path, text);
    out.written++;
  }
  return out;
}
