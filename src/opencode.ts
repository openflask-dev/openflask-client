// OpenCode has plugins where the others have hooks. This one holds no rules of its own: it hands what happens to the
// same "flask hook" the other agents' hooks call, and does what that answers.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export const pluginFile = (env: NodeJS.ProcessEnv = process.env): string =>
  join(env.XDG_CONFIG_HOME ?? join(env.HOME ?? homedir(), '.config'), 'opencode', 'plugins', 'openflask.js');

const source = (node: string, client: string): string => `// Written by "flask init"; "flask uninstall" removes it.
import { execFile } from 'node:child_process';

const flask = (name, directory, input) =>
  new Promise((done) => {
    const child = execFile(
      ${JSON.stringify(node)},
      [${JSON.stringify(client)}, 'hook', name, 'opencode'],
      { cwd: directory, env: { ...process.env, CLAUDE_PROJECT_DIR: directory }, timeout: 15000 },
      (error, out) => {
        // Whatever goes wrong here must not get in the way of the person's work.
        try {
          done(error || !out.trim() ? {} : JSON.parse(out));
        } catch {
          done({});
        }
      },
    );
    child.stdin.end(JSON.stringify(input));
  });

export default {
  id: 'openflask',
  setup: async (ctx) => {
    const directory = ctx.location.directory;
    const rules = new Map();
    // A subagent's task arrives as a prompt too, and is not the person speaking.
    const isSubagent = async (sessionID) => {
      try {
        const found = await ctx.session.get({ sessionID });
        return Boolean((found?.data ?? found)?.parentID);
      } catch {
        return false;
      }
    };
    await ctx.session.hook('prompt', async (event) => {
      if (!(await isSubagent(event.sessionID))) await flask('prompt', directory, {});
    });
    await ctx.session.hook('context', async (event) => {
      if (!rules.has(event.sessionID)) {
        const answer = await flask('session-start', directory, {});
        rules.set(event.sessionID, answer.hookSpecificOutput?.additionalContext ?? '');
      }
      const text = rules.get(event.sessionID);
      if (text) event.system.push({ type: 'text', text });
    });
    await ctx.permission.hook('evaluate', async (event) => {
      if (event.effect === 'deny' || (event.action !== 'edit' && event.action !== 'write')) return;
      for (const file of event.resources) {
        const said = (await flask('before-edit', directory, { tool_input: { file_path: file } })).hookSpecificOutput;
        if (!said?.permissionDecision) continue;
        event.effect = said.permissionDecision;
        event.message = said.permissionDecisionReason;
        if (event.effect === 'deny') return;
      }
    });
  },
};
`;

export function installOpencode(client: string): string {
  const file = pluginFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source(process.execPath, client));
  return file;
}

export function removeOpencode(): void {
  if (existsSync(pluginFile())) rmSync(pluginFile());
}
