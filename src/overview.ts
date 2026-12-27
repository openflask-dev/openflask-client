// What the person sees of a local run, always in the same shape: the pipeline and its phases when it starts, then each phase as
// it starts and as it ends. It is made here, from what is recorded, and not left to the agent: the agent passes it on.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contextDir, tryGit, type Entry, type LocalRun, type Step } from './run';
import type { PipelineNode } from './standards';

interface Finding {
  severity?: string;
  file?: string;
  line?: number;
  title?: string;
}

// The way through the pipeline when all goes well: the first outcome of every step.
export function route(run: Pick<LocalRun, 'spec'>): PipelineNode[] {
  const out: PipelineNode[] = [];
  let id: string | undefined = run.spec.entry;
  while (id) {
    const node: PipelineNode | undefined = run.spec.nodes.find((n) => n.id === id);
    if (!node || node.type === 'terminal' || out.includes(node)) break;
    out.push(node);
    const good: string | undefined = node.outcomes?.[0] ?? (node.type === 'gate' ? 'pass' : undefined);
    id = run.spec.transitions.find((t) => t.from === node.id && t.on === good)?.to;
  }
  return out;
}

const lasted = (ms: number): string => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};
const cut = (text: string, length: number): string =>
  text.length > length ? `${text.slice(0, length).trimEnd()}…` : text;

function named(run: LocalRun, node: PipelineNode, visit: number): string {
  const all = route(run);
  const at = all.indexOf(node);
  return `${at < 0 ? '' : `Phase ${at + 1} of ${all.length}: `}${node.display.name}${visit > 1 ? ` (round ${visit})` : ''}`;
}

// Where the run is, in one line: what is done, what is at work, what is still to come.
function progress(run: LocalRun): string {
  return route(run)
    .map((n) => {
      const last = run.history.filter((h) => h.node === n.id).at(-1);
      const mark = n.id === run.node ? '▶' : last?.outcome === (n.outcomes?.[0] ?? 'pass') ? '✔' : '○';
      return `${mark} ${n.display.name}`;
    })
    .join('   ');
}

// What stays on screen under the prompt all through a run, and after it.
export function status(run: LocalRun, now = Date.now()): string {
  const node = run.spec.nodes.find((n) => n.id === run.node);
  if (!node) {
    const pr = run.published?.prUrl ? ` · ${run.published.prUrl}` : '';
    return `OpenFlask · ${run.pipelineName} · done: ${run.outcome}${pr}\n${progress(run)}`;
  }
  const since = run.history.at(-1)?.at ?? run.startedAt;
  const state = run.together?.asked ? 'your turn' : lasted(now - since);
  return `OpenFlask${run.step ? ` · stream step ${run.step}` : ''} · ${run.pipelineName} · ${named(run, node, run.visits[node.id] ?? 1)} · ${state}\n${progress(run)}`;
}

// Every comment of a run is this one line, so that it can be found again in a long conversation.
const tag = (run: LocalRun, ...rest: string[]): string =>
  ['◆ OpenFlask', ...(run.step ? [`Stream step ${run.step}`] : []), `Pipeline: ${run.pipelineName}`, ...rest].join(
    ' | ',
  );

export function headline(run: LocalRun, node: PipelineNode, visit: number, state: string): string {
  const all = route(run);
  const at = all.indexOf(node);
  const phase = `${at < 0 ? 'Phase' : `Phase ${at + 1}/${all.length}`}: ${node.display.name}`;
  return tag(run, visit > 1 ? `${phase} (round ${visit})` : phase, state);
}

// What the line says is beginning: in a step the person takes part in, which round of it.
export function roundOf(run: LocalRun, node: PipelineNode): string {
  if (run.together?.node !== node.id) return 'STARTED';
  return run.together.stage === 'propose' ? 'PROPOSING' : 'BUILDING';
}

export function opening(run: LocalRun): string {
  return [
    `### OpenFlask · ${run.pipelineName}`,
    '',
    `**Branch:** \`${run.branch}\`  `,
    `**Phases:** ${route(run)
      .map((n, i) => `${i + 1}. ${n.display.name}`)
      .join(' → ')}`,
  ].join('\n');
}

export function starting(run: LocalRun, node: PipelineNode, visit: number): string {
  return `${progress(run)}\n\n${headline(run, node, visit, roundOf(run, node))}`;
}

function filesChanged(top: string, run: LocalRun): string {
  const lines = (tryGit(top, 'diff', '--numstat', '--no-renames', `origin/${run.baseBranch}...HEAD`) ?? '')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
  if (!lines.length) return '';
  const sum = (i: number): number => lines.reduce((n, l) => n + (Number(l[i]) || 0), 0);
  const names = lines.slice(0, 6).map((l) => `\`${l[2]}\``);
  const more = lines.length > names.length ? ` and ${lines.length - names.length} more` : '';
  return `**Changed so far:** ${names.join(', ')}${more} (+${sum(0)} −${sum(1)})`;
}

function findings(top: string, entry: Entry): string[] {
  const file = join(contextDir(top), entry.node, String(entry.visit), 'findings.json');
  if (!existsSync(file)) return [];
  const all = JSON.parse(readFileSync(file, 'utf8')) as Finding[];
  return all.map(
    (f) =>
      `- **${f.severity ?? 'finding'}:** ${f.title ?? ''}${f.file ? ` (\`${f.file}${f.line ? `:${f.line}` : ''}\`)` : ''}`,
  );
}

const checksOf = (run: LocalRun, node: PipelineNode): string =>
  (node.checks ?? [])
    .flatMap((c) => {
      if (c.use === 'protected') return ['protected files'];
      if (c.use === 'secrets') return ['secrets'];
      if (c.use !== 'command') return [];
      const command = (c.run ?? '').split('{checkCommand}').join(run.checkCommand).trim();
      return command ? [`\`${command}\``] : [];
    })
    .join(', ');

// The lines of a failed command that say what failed, where they can be told; else its end.
function failure(summary: string): string {
  const lines = summary.split('\n').filter((l) => l.trim());
  const telling = lines.filter((l) => /✖|✗|^\s*not ok|\bFAIL(ED)?\b|\berror\b/i.test(l));
  const shown = (telling.length ? telling.slice(0, 6) : lines.slice(-6)).map((l) => cut(l.trim(), 200));
  return `\`\`\`text\n${shown.join('\n').replaceAll('```', "'''")}\n\`\`\``;
}

// How one phase ended. `since` is when it started.
export function ended(top: string, run: LocalRun, entry: Entry, since: number): string {
  const node = run.spec.nodes.find((n) => n.id === entry.node);
  if (!node) return '';
  const line = (state: string): string => headline(run, node, entry.visit, state);
  const time = lasted(entry.at - since);
  if (entry.kind === 'gate') {
    const checks = checksOf(run, node);
    return entry.outcome === (node.outcomes?.[0] ?? 'pass')
      ? `${line(`PASSED (${time})`)}${checks ? `\nChecked: ${checks}` : ''}`
      : `${line(`FAILED: ${entry.outcome} (${time})`)}\n\n${failure(entry.summary)}`;
  }
  const found = findings(top, entry);
  return [
    line(`FINISHED: ${entry.outcome} (${time})`),
    cut(entry.summary, 4000),
    ...(found.length ? [found.join('\n')] : []),
    ...(node.commit ? [filesChanged(top, run)] : []),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// What became of the branch.
function published(run: LocalRun): string {
  const p = run.published;
  if (!p) return '';
  const said = p.prUrl
    ? `**Pull request:** ${p.prUrl}`
    : p.pushed
      ? `Pushed \`${run.branch}\`.`
      : 'Nothing was pushed.';
  return p.note ? `${said} (${p.note})` : said;
}

export function closing(top: string, run: LocalRun): string {
  const end = run.spec.nodes.find((n) => n.type === 'terminal' && n.id === run.endedAt);
  const last = run.history.at(-1);
  const rounds = run.history.filter((h) => h.kind === 'agent').length;
  return [
    tag(run, run.outcome === 'stopped' ? 'STOPPED' : `DONE: ${run.outcome}`),
    [
      // What the pipeline says of publishing is of the server's run; what happened here is said below.
      end?.display.description,
      `${rounds} agent ${rounds === 1 ? 'phase' : 'phases'}, ${lasted((last?.at ?? Date.now()) - run.startedAt)} in all, on \`${run.branch}\`.`,
    ]
      .filter(Boolean)
      .join(' '),
    filesChanged(top, run).replace('Changed so far', 'Changed'),
    published(run),
  ]
    .filter(Boolean)
    .join('\n\n');
}

// What is new since the person was last told: the opening once, every phase that ended, and the phase that starts or the end.
export function news(top: string, step: Step): string {
  const { run } = step;
  // A run brought here from OpenFlask has phases that ended there: those are not told again.
  const from = run.shown ?? run.history.filter((h) => h.at < run.startedAt).length;
  const parts = run.shown === undefined ? [opening(run)] : [];
  run.history.forEach((entry, i) => {
    if (i < from) return;
    const since = Math.max(run.startedAt, run.history[i - 1]?.at ?? 0);
    parts.push(ended(top, run, entry, since));
  });
  if (step.kind === 'ended') parts.push(closing(top, run));
  else if (step.node) parts.push(starting(run, step.node, step.visit ?? 1));
  return parts.filter(Boolean).join('\n\n');
}
