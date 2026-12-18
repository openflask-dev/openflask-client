// `flask watch <job>`: follows what OpenFlask's agents say and do, as it happens.
import type { RestApi } from './api';

export interface Conversation {
  stage: string;
  round: number;
  agent: string;
  entries: Array<{ type: string; text: string; tools: Array<{ name: string; input: string }> }>;
}

const clip = (text: string, max: number): string => (text.length > max ? `${text.slice(0, max)}…` : text);
// Other people wrote this: no control codes reach the terminal.
// oxlint-disable-next-line no-control-regex -- strips control characters from text shown in a terminal
const plain = (text: string): string => text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');

interface Seen {
  tools: number;
  text: boolean;
}

// The lines not printed yet. The newest entry may still be being written: its tools are shown as
// they come, and its words once something follows it.
export function news(conversation: Conversation[], seen: Map<string, Seen>, finished: boolean): string[] {
  const lines: string[] = [];
  conversation.forEach((stage, s) => {
    const key = `${stage.stage}/${stage.round}/${stage.agent}`;
    stage.entries.forEach((entry, i) => {
      const id = `${key}/${i}`;
      const was = seen.get(id) ?? { tools: 0, text: false };
      if (!seen.has(`${key}`)) {
        seen.set(key, { tools: 0, text: true });
        lines.push(`\n== ${stage.stage}${stage.round > 1 ? ` (round ${stage.round})` : ''}, ${stage.agent}`);
      }
      const settled = finished || i < stage.entries.length - 1 || s < conversation.length - 1 || entry.type === 'user';
      if (settled && !was.text && entry.text.trim()) {
        lines.push(
          entry.type === 'user'
            ? `> ${clip(entry.text.trim().replace(/\s+/g, ' '), 300)}`
            : clip(entry.text.trim(), 2000),
        );
        was.text = true;
      }
      for (const tool of entry.tools.slice(was.tools))
        lines.push(`  · ${tool.name} ${clip(tool.input.replace(/\s+/g, ' '), 140)}`);
      was.tools = Math.max(was.tools, entry.tools.length);
      seen.set(id, was);
    });
  });
  return lines.map(plain);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function watchJob(
  api: Pick<RestApi, 'status' | 'conversation'>,
  jobId: string,
  print: (line: string) => void,
  everyMs = 3000,
): Promise<void> {
  const seen = new Map<string, Seen>();
  let phase = '';
  let failures = 0;
  for (;;) {
    try {
      const status = (await api.status(jobId)) as {
        workflowStatus: string;
        phase: string;
        waitingFor?: { node: string; holder?: { name: string } | null } | null;
      };
      const done = status.workflowStatus !== 'RUNNING';
      const waiting = done ? null : status.waitingFor;
      for (const line of news((await api.conversation(jobId)) as Conversation[], seen, done || Boolean(waiting)))
        print(line);
      if (done) return print(`\njob ${jobId}: ${status.phase}`);
      if (waiting)
        return print(`\njob ${jobId}: the "${waiting.node}" step is with ${waiting.holder?.name ?? 'nobody'}`);
      if (status.phase !== phase) print(`\n-- now at ${(phase = status.phase)}`);
      failures = 0;
    } catch (e) {
      // A restart of the server is not the end of watching.
      if (++failures >= 5 || [401, 403, 404].includes((e as { status?: number }).status ?? 0)) throw e;
    }
    await sleep(everyMs);
  }
}
