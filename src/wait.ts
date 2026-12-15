// Waits for a job to end by asking for its status.
import type { FactoryApi } from './api';

export interface WaitResult {
  done: boolean;
  jobId: string;
  workflowStatus: string;
  phase: string | null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function waitForJob(
  api: Pick<FactoryApi, 'status'>,
  jobId: string,
  timeoutMs: number,
  everyMs = 3000,
  onPhase?: (phase: string) => void,
): Promise<WaitResult> {
  const deadline = Date.now() + timeoutMs;
  let last: WaitResult = { done: false, jobId, workflowStatus: 'QUEUED', phase: null };
  let seen: string | null = null;
  for (;;) {
    try {
      const s = (await api.status(jobId)) as { workflowStatus: string; phase: string };
      last = { done: s.workflowStatus !== 'RUNNING', jobId, workflowStatus: s.workflowStatus, phase: s.phase };
    } catch (e) {
      // A queued follow-up does not exist until the run before it ends.
      if ((e as { status?: number }).status !== 404 && !/not found/i.test((e as Error).message)) throw e;
    }
    if (last.phase && last.phase !== seen) {
      seen = last.phase;
      onPhase?.(seen);
    }
    if (last.done || Date.now() + everyMs > deadline) return last;
    await sleep(everyMs);
  }
}
