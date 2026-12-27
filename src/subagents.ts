// One subagent per OpenFlask agent, in the person's own harness, for the steps of a local run that need a fresh context
// (a review, say). Written from the standards kept on this machine, so they follow the company's agents.
// Claude Code and OpenCode have subagents; in Codex and Cursor those steps run in the main conversation.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { AgentId } from './agents';
import { subagentName } from './run';
import { choose, readCaps, type Caps, type Choice, type ModelRun } from './models';
import type { PipelineNode, Standards } from './standards';

const home = (env: NodeJS.ProcessEnv): string => env.HOME ?? homedir();

function folder(agent: AgentId, env: NodeJS.ProcessEnv): string | null {
  if (agent === 'claude') return join(env.CLAUDE_CONFIG_DIR ?? join(home(env), '.claude'), 'agents');
  if (agent === 'opencode') return join(env.XDG_CONFIG_HOME ?? join(home(env), '.config'), 'opencode', 'agent');
  return null;
}

const MARK = '<!-- written by "flask setup" from the company\'s standards; it is replaced when they change -->';

type Agent = Standards['agents'][number];

// What an agent runs on here: what is asked, as far as this harness can do it and the person's cap allows.
const chosen = (standards: Standards, run: ModelRun | undefined, caps: Caps): Choice =>
  choose(run, standards.harnesses?.claude, caps);

// An agent has a subagent for its own settings, and one more for each other way a step (or a fallback) asks it to run.
export function subagentFor(standards: Standards, agentId: string, choice: Choice, caps: Caps): string {
  const usual = chosen(standards, standards.agents.find((a) => a.id === agentId)?.run, caps);
  if (choice.model === usual.model && choice.effort === usual.effort) return subagentName(agentId);
  const settings = [choice.model ?? 'own', choice.effort ?? 'own'].join('-').replace(/[^\w-]+/g, '-');
  return `${subagentName(agentId)}-${settings}`;
}

// The subagents for one step: the one to start, and the one to start should its model not be available.
export function stepSubagent(
  standards: Standards,
  node: PipelineNode,
  caps: Caps,
): { name: string; fallback?: string } {
  const choice = chosen(standards, node.run, caps);
  const name = (c: Choice): string => subagentFor(standards, node.agent ?? '', c, caps);
  return {
    name: name(choice),
    ...(choice.fallback ? { fallback: name({ model: choice.fallback, effort: choice.effort }) } : {}),
  };
}

function file(agent: AgentId, flaskAgent: Agent, name: string, choice: Choice): string {
  const description = `OpenFlask's ${flaskAgent.label.toLowerCase()} (${flaskAgent.description || flaskAgent.id}). Use it for a phase of an OpenFlask pipeline run on this machine, when "flask" says to start ${name}.`;
  // Only Claude Code takes these: other harnesses run a subagent on their own model.
  const runs =
    agent === 'claude'
      ? `${choice.model ? `\nmodel: ${choice.model}` : ''}${choice.effort ? `\neffort: ${choice.effort}` : ''}`
      : '';
  const front =
    agent === 'claude'
      ? `---\nname: ${name}\ndescription: ${JSON.stringify(description)}${runs}\n---`
      : `---\ndescription: ${JSON.stringify(description)}\nmode: subagent\n---`;
  return `${front}\n${MARK}\n\nYou are OpenFlask's ${flaskAgent.label.toLowerCase()}, running one step of an OpenFlask pipeline on the person's machine. The step is written in .flask-run/STEP.md in the clone you are given: read it and do exactly that step, nothing more. Write your results where it says, and end with the outcome.\n\n${flaskAgent.instructions}\n`;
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
  const caps = readCaps(env);
  const wanted = subagents(standards, caps);
  for (const [name, { flaskAgent, choice }] of wanted) {
    const path = join(dir, `${name}.md`);
    const text = file(agent, flaskAgent, name, choice);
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
  // Ours that nothing asks for any more.
  for (const found of readdirSync(dir)) {
    const path = join(dir, found);
    if (
      found.startsWith('flask-') &&
      !wanted.has(found.replace(/\.md$/, '')) &&
      readFileSync(path, 'utf8').includes(MARK)
    )
      rmSync(path);
  }
  return out;
}

function subagents(standards: Standards, caps: Caps): Map<string, { flaskAgent: Agent; choice: Choice }> {
  const out = new Map<string, { flaskAgent: Agent; choice: Choice }>();
  const add = (flaskAgent: Agent, choice: Choice): void => {
    out.set(subagentFor(standards, flaskAgent.id, choice, caps), { flaskAgent, choice });
    if (choice.fallback) add(flaskAgent, { model: choice.fallback, effort: choice.effort });
  };
  for (const flaskAgent of standards.agents) {
    add(flaskAgent, chosen(standards, flaskAgent.run, caps));
    for (const node of standards.pipelines?.flatMap((p) => p.spec.nodes) ?? [])
      if (node.type === 'agent' && node.agent === flaskAgent.id && node.run)
        add(flaskAgent, chosen(standards, node.run, caps));
  }
  return out;
}
