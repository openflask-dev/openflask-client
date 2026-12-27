import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { capCommand, choose, readCaps, type Harness } from '../src/models';
import type { Standards } from '../src/standards';
import { installSubagents, stepSubagent } from '../src/subagents';

const claude: Harness = {
  provider: 'anthropic',
  quality: { low: 'haiku', medium: 'sonnet', high: 'opus', 'very-high': 'fable' },
  reasoning: { low: 'low', medium: 'medium', high: 'high', 'very-high': 'xhigh' },
};

test('the preferred model is used where the harness has its provider, else the one for the quality', () => {
  assert.deepEqual(choose({ model: 'anthropic/claude-opus-5-5', quality: 'high', reasoning: 'very-high' }, claude), {
    model: 'claude-opus-5-5',
    effort: 'xhigh',
    fallback: 'opus',
  });
  assert.deepEqual(choose({ model: 'deepseek/deepseek-v4-pro', quality: 'medium' }, claude), { model: 'sonnet' });
  // Nothing to go by: the person's own model.
  assert.deepEqual(choose({ model: 'deepseek/deepseek-v4-pro' }, claude), {});
  assert.deepEqual(choose(undefined, claude), {});
});

test('a cap lowers what is asked above it, and raises nothing', () => {
  const caps = { quality: 'high', reasoning: 'medium' } as const;
  assert.deepEqual(choose({ model: 'anthropic/claude-fable-5-2', reasoning: 'very-high' }, claude, caps), {
    model: 'opus',
    effort: 'medium',
  });
  assert.deepEqual(choose({ model: 'x/y', quality: 'very-high' }, claude, caps), { model: 'opus' });
  assert.deepEqual(choose({ model: 'x/y', quality: 'low', reasoning: 'low' }, claude, caps), {
    model: 'haiku',
    effort: 'low',
  });
  assert.equal(choose({ model: 'anthropic/claude-sonnet-5-5' }, claude, caps).model, 'claude-sonnet-5-5');
  // A new kind of model, of no level that can be told, might be above it.
  assert.equal(choose({ model: 'anthropic/claude-new-9' }, claude, caps).model, 'opus');
});

test('the cap is off until set, and can be taken away', () => {
  const env = { OPENFLASK_CONFIG: join(mkdtempSync(join(tmpdir(), 'flask-cap-')), 'config.json') };
  assert.deepEqual(readCaps(env), {});
  capCommand(['quality', 'high'], env);
  capCommand(['reasoning', 'low'], env);
  assert.deepEqual(readCaps(env), { quality: 'high', reasoning: 'low' });
  assert.deepEqual(capCommand(['reset', 'quality'], env), { reasoning: 'low' });
  assert.deepEqual(capCommand(['reset'], env), {});
  assert.deepEqual(readCaps(env), {});
  assert.throws(() => capCommand(['quality', 'best'], env), /usage/);
  assert.throws(() => capCommand(['cost', 'low'], env), /usage/);
});

test('a step that asks for more has a subagent of its own, which says what it runs on', () => {
  const home = mkdtempSync(join(tmpdir(), 'flask-models-'));
  // The cap is kept beside the config, which HOME alone does not move.
  const env = { HOME: home, OPENFLASK_CONFIG: join(home, 'config.json') };
  const step = {
    id: 'look',
    type: 'agent' as const,
    agent: 'critic',
    run: { model: 'anthropic/claude-opus-5-5', quality: 'high' as const, reasoning: 'very-high' as const },
    display: { name: 'Look' },
  };
  const standards = {
    harnesses: { claude },
    agents: [
      {
        id: 'critic',
        label: 'Critic',
        description: '',
        instructions: '',
        skills: [],
        run: { model: 'x/y', quality: 'medium', reasoning: 'high' },
      },
    ],
    pipelines: [{ spec: { nodes: [step] } }],
  } as unknown as Standards;
  installSubagents('claude', standards, env);
  const dir = join(env.HOME, '.claude', 'agents');
  const names = stepSubagent(standards, step, {});
  assert.equal(names.name, 'flask-critic-claude-opus-5-5-xhigh');
  assert.equal(names.fallback, 'flask-critic-opus-xhigh');
  const said = (name: string) => readFileSync(join(dir, `${name}.md`), 'utf8');
  assert.match(said(names.name), /\nmodel: claude-opus-5-5\neffort: xhigh\n/);
  assert.match(said('flask-critic'), /\nmodel: sonnet\neffort: high\n/);

  // With a cap the subagents are written again, and those no longer asked for go.
  capCommand(['quality', 'low'], env);
  installSubagents('claude', standards, env);
  assert.match(said('flask-critic'), /\nmodel: haiku\n/);
  assert.ok(!readdirSync(dir).includes(`${names.name}.md`));
});
