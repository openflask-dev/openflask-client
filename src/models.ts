// What each phase of a run here runs on. The company says it (a preferred model, and how strong a model and how much thought the
// step needs), this machine's harness decides what of that it can do, and the person may cap it: a cap lowers what is asked
// above it, and never raises anything. With nothing said, a phase runs on the person's own model.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { configPath } from './config';

export const LEVELS = ['low', 'medium', 'high', 'very-high'] as const;
export type Level = (typeof LEVELS)[number];

export interface ModelRun {
  // provider/model, as the server names it.
  model?: string;
  quality?: Level;
  reasoning?: Level;
}

export interface Harness {
  provider: string;
  quality?: Partial<Record<Level, string>>;
  reasoning?: Partial<Record<Level, string>>;
}

export interface Caps {
  quality?: Level;
  reasoning?: Level;
}

// What the harness is told. `fallback` is what to use should it not be able to run `model`.
export interface Choice {
  model?: string;
  effort?: string;
  fallback?: string;
}

const rank = (level: Level): number => LEVELS.indexOf(level);
const lower = (level: Level, cap: Level | undefined): Level => (cap && rank(level) > rank(cap) ? cap : level);

// The level a model is of, told by which of the harness's names it carries ("claude-opus-5-5" is an "opus").
const levelOf = (model: string, harness: Harness): Level | undefined =>
  [...LEVELS].reverse().find((l) => harness.quality?.[l] && model.includes(harness.quality[l]));

export function choose(run: ModelRun | undefined, harness: Harness | undefined, caps: Caps = {}): Choice {
  if (!run || !harness) return {};
  const [provider, id] = (run.model ?? '').split('/');
  const exact = provider === harness.provider ? id : undefined;
  const named = (level: Level | undefined): string | undefined =>
    level ? harness.quality?.[lower(level, caps.quality)] : undefined;
  const asked = (exact ? levelOf(exact, harness) : undefined) ?? run.quality;
  // A preferred model of a level that cannot be told might be above the cap, so the cap's own model is used.
  const over = caps.quality && (asked ? rank(asked) > rank(caps.quality) : Boolean(exact));
  const model = over ? harness.quality?.[caps.quality!] : (exact ?? named(run.quality));
  const fallback = model && model === exact ? named(run.quality) : undefined;
  const effort = run.reasoning ? harness.reasoning?.[lower(run.reasoning, caps.reasoning)] : undefined;
  return { ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(fallback ? { fallback } : {}) };
}

// ---- the cap ----

// Its own file, so that signing in and out leaves it alone.
const capsPath = (env: NodeJS.ProcessEnv): string => join(dirname(configPath(env)), 'caps.json');

export function readCaps(env: NodeJS.ProcessEnv = process.env): Caps {
  const path = capsPath(env);
  return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as Caps) : {};
}

export function saveCaps(caps: Caps, env: NodeJS.ProcessEnv = process.env): void {
  const path = capsPath(env);
  if (!Object.values(caps).some(Boolean)) return rmSync(path, { force: true });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(caps)}\n`);
}

// `flask cap`, `flask cap quality|reasoning <level>`, `flask cap reset [quality|reasoning]`. Returns the caps after it.
export function capCommand(args: string[], env: NodeJS.ProcessEnv = process.env): Caps {
  const [what, value] = args;
  const caps = readCaps(env);
  if (!what) return caps;
  const usage = `usage: flask cap [quality|reasoning <${LEVELS.join('|')}>] | flask cap reset [quality|reasoning]`;
  const kind = (name: string | undefined): keyof Caps => {
    if (name !== 'quality' && name !== 'reasoning') throw new Error(usage);
    return name;
  };
  if (what === 'reset') {
    if (value) delete caps[kind(value)];
    else return (saveCaps({}, env), {});
  } else {
    const level = LEVELS.find((l) => l === value);
    if (!level) throw new Error(usage);
    caps[kind(what)] = level;
  }
  saveCaps(caps, env);
  return caps;
}
