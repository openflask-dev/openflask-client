// A step that the pipeline lets a person run (`by: [flask, person]`) is done with them here: the agent first proposes how it
// would go about it, they agree or correct it, it builds, and they approve the result or ask for more. Only their word moves
// the run on. Every other step runs by itself.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { git, type LocalRun } from './run';
import type { PipelineNode } from './standards';

export interface Together {
  node: string;
  visit: number;
  stage: 'propose' | 'build';
  // What the person said, in their words, oldest first.
  notes: string[];
  // When they were last asked; unset once they answered.
  asked?: number;
}

export const withPerson = (node: PipelineNode | undefined): boolean =>
  node?.type === 'agent' && Boolean(node.by?.includes('person'));

// Where the run's current visit of such a step stands, begun if it has not been.
export function together(run: LocalRun, node: PipelineNode, visit: number): Together {
  if (run.together?.node !== node.id || run.together.visit !== visit)
    run.together = { node: node.id, visit, stage: 'propose', notes: [] };
  return run.together;
}

const PROPOSAL = 'proposal.md';
const read = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8').trim() : '');

// What the step's notes say first, over anything further down.
export function roundNotes(state: Together, dir: string, stepDir: string): string {
  const said = state.notes.length
    ? `\n\nWhat the person said, oldest first (the last word wins):\n${state.notes.map((n) => `- ${n}`).join('\n')}`
    : '';
  if (state.stage === 'propose')
    return `## This round: propose, change nothing

A person takes part in this step, and decides the direction with you before anything is built. The request is in \`.flask-run/task.md\`. Do not implement it, write no code and run no tests: they have not decided yet. Read only what you need to have an opinion, then write to \`${dir}/${PROPOSAL}\`, in no more than 200 words: how you would approach it, which files you expect to touch, the choices that are theirs to make, and what you need to know. A direction, not the implementation. Change no other file. Your last message is then only: proposed${said}`;
  const agreed = read(join(stepDir, PROPOSAL));
  return `## This round: do what was agreed

The person agreed to this approach. Keep to it, and if it turns out not to work, say so instead of doing something else.${agreed ? `\n\n${agreed}` : ''}${said}`;
}

// What the person is asked, for the round that just ended.
export function question(top: string, state: Together, stepDir: string): string {
  if (state.stage === 'propose') {
    const proposal = read(join(stepDir, PROPOSAL));
    if (!proposal) throw new Error('there is no proposal yet: the phase has to write it first');
    return `${proposal}\n\n**Do you agree with this direction, or what should be different?**`;
  }
  const done = read(join(stepDir, 'output.md'));
  if (!done) throw new Error('there is nothing to show yet: the phase has to say what it did first');
  const files = git(top, 'status', '--porcelain', '--', '.', ':!.flask-run')
    .split('\n')
    .filter(Boolean)
    .map((l) => `\`${l.replace(/^\s*\S+\s+/, '')}\``);
  return `${done}${files.length ? `\n\n**Changed:** ${files.join(', ')}` : ''}\n\n**Are you happy with this, or should something change?** Once you are, the other phases run by themselves.`;
}

// ---- that it is the person who answers ----

// Written by the hook that runs when the person sends a message, so that the agent cannot answer in their place.
// The agent whose hooks are speaking; one file each, so that one's hooks say nothing about another's.
export type Host = 'claude' | 'codex' | 'opencode';
const saidFile = (top: string, host: Host): string =>
  resolve(top, git(top, 'rev-parse', '--git-path', host === 'claude' ? 'flask-said' : `flask-said-${host}`));
export const personSaid = (top: string, host: Host = 'claude'): void =>
  writeFileSync(saidFile(top, host), String(Date.now()));
// Whether that agent's hook has ever told of a message here: one installed but not yet trusted never has.
export const heardBefore = (top: string, host: Host): boolean => existsSync(saidFile(top, host));

export function heardFrom(top: string, state: Together, host: Host = 'claude'): void {
  if (!state.asked) throw new Error('the person has not been asked yet: run flask ask, and wait for their answer');
  if (Number(read(saidFile(top, host)) || 0) < state.asked)
    throw new Error('the person has not answered yet: stop, and wait for what they say');
}
