// Checks that the agent files point at AGENTS.md instead of copying it.
//
//   node scripts/check-agent-files.mjs
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const problems = [];
const read = (file) => readFileSync(join(root, file), 'utf8');
const fail = (message) => problems.push(message);

if (!existsSync(join(root, 'AGENTS.md'))) fail('AGENTS.md is missing');
const rules = existsSync(join(root, 'AGENTS.md')) ? read('AGENTS.md') : '';
const ruleLines = new Set(
  rules
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 40),
);

// A pointer says where the rules are and stays small; it must not repeat a line of them.
const pointers = [
  { file: 'CLAUDE.md', must: /^@AGENTS\.md$/m, max: 400 },
  { file: '.github/copilot-instructions.md', must: /AGENTS\.md/, max: 800 },
  { file: '.cursor/rules/agents.mdc', must: /alwaysApply:\s*true[\s\S]*AGENTS\.md/, max: 600 },
  { file: '.gemini/settings.json', must: /"fileName":\s*\[\s*"AGENTS\.md"\s*\]/, max: 300 },
];
for (const { file, must, max } of pointers) {
  if (!existsSync(join(root, file))) {
    fail(`${file} is missing: it must point at AGENTS.md`);
    continue;
  }
  const text = read(file);
  if (!must.test(text)) fail(`${file} does not point at AGENTS.md`);
  if (text.length > max)
    fail(`${file} is ${text.length} characters (limit ${max}): it must point at AGENTS.md, not copy it`);
  for (const line of text.split('\n'))
    if (ruleLines.has(line.trim())) fail(`${file} copies a line of AGENTS.md: "${line.trim().slice(0, 60)}"`);
}

// Every nested AGENTS.md is listed in the root one.
const nested = [];
const walk = (dir) => {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (['node_modules', 'dist', '.git', 'playground'].includes(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (entry.name === 'AGENTS.md' && dir !== '.') nested.push(path);
  }
};
walk('.');
for (const file of nested)
  if (!rules.includes(`(${file})`)) fail(`${file} is not listed in AGENTS.md under "Rules that apply to one part"`);
for (const [, target] of rules.matchAll(/\]\(((?:src|docs)\/[^)#]+)\)/g))
  if (!existsSync(join(root, target))) fail(`AGENTS.md links to ${target}, which does not exist`);

if (problems.length) {
  console.error(`agent files: ${problems.length} problem(s)\n- ${problems.join('\n- ')}`);
  process.exit(1);
}
console.log(`agent files ok: ${pointers.length} pointers, ${nested.length} nested rule files`);
