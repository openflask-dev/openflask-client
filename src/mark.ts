// The note left in a checkout that holds a step: which job it is, and whether the conversation is
// shared. The agent hooks report only where there is one.
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface StageMark {
  jobId: string;
  node: string;
  baseBranch: string;
  share: boolean;
}

const fileIn = (top: string): string => join(top, '.faber-run', 'stage.json');

export function readMark(top: string): StageMark | null {
  try {
    const mark = JSON.parse(readFileSync(fileIn(top), 'utf8')) as StageMark;
    return typeof mark.jobId === 'string' && mark.jobId ? mark : null;
  } catch {
    return null;
  }
}

export const writeMark = (top: string, mark: StageMark): void => writeFileSync(fileIn(top), `${JSON.stringify(mark)}\n`);

// The checkout holding a step at this folder or above it.
export function findMark(directory: string): { top: string; mark: StageMark } | null {
  for (let dir = resolve(directory); ; dir = dirname(dir)) {
    if (existsSync(fileIn(dir))) {
      const mark = readMark(dir);
      return mark ? { top: dir, mark } : null;
    }
    if (dirname(dir) === dir) return null;
  }
}

// The step is no longer this checkout's: nothing more is reported from it.
export function dropMark(directory: string, jobId: string): void {
  const found = findMark(directory);
  if (found?.mark.jobId === jobId) rmSync(fileIn(found.top), { force: true });
}

export function share(directory: string, jobId: string, on: boolean): void {
  const found = findMark(directory);
  if (found?.mark.jobId !== jobId) throw new Error(`run this in the checkout where you took job ${jobId}`);
  writeMark(found.top, { ...found.mark, share: on });
}
