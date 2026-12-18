// The subagents come from the agents in the standards, one file per agent id.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type * as SubagentsModule from '../src/subagents';
import type { Standards } from '../src/standards';

// oxlint-disable-next-line typescript/no-require-imports -- the test runs the built files, not the sources
const { installSubagents } = require(resolve('dist/subagents.js')) as typeof SubagentsModule;

test('a subagent is written for each agent, named by its id', () => {
  const home = mkdtempSync(join(tmpdir(), 'flask-sub-'));
  const standards = {
    agents: [
      {
        id: 'reviewer',
        label: 'Reviewer',
        description: 'Reviews a diff',
        instructions: 'Look closely.',
        skills: [],
        shell: false,
      },
      {
        id: 'my-reviewer',
        label: 'My reviewer',
        description: '',
        instructions: 'Look very closely.',
        skills: [],
        shell: false,
      },
    ],
  } as unknown as Standards;
  const done = installSubagents('claude', standards, { HOME: home });
  assert.equal(done?.written, 2);
  const dir = join(home, '.claude', 'agents');
  assert.ok(existsSync(join(dir, 'flask-reviewer.md')));
  assert.match(readFileSync(join(dir, 'flask-my-reviewer.md'), 'utf8'), /Look very closely\./);
});
