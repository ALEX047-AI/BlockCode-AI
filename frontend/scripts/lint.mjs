// npm run lint — ESLint 9 по исходникам frontend.
// Набор ESLint лежит в tools/lint со своим package-lock.json: typescript-eslint требует JS API TypeScript 6,
// а проект собирается TypeScript 7. При первом запуске набор устанавливается через `npm ci`.
// Аргументы передаются ESLint как есть (например, `npm run lint -- --max-warnings 0`).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const frontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tools = path.join(frontend, 'tools', 'lint');
const eslintBin = path.join(tools, 'node_modules', 'eslint', 'bin', 'eslint.js');

function run(cmd, args, opts) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (r.error) throw r.error;
  return r.status ?? 1;
}

if (!existsSync(eslintBin)) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const code = run(npm, ['ci', '--no-audit', '--no-fund'], { cwd: tools, shell: process.platform === 'win32' });
  if (code !== 0) process.exit(code);
}

process.exit(
  run(process.execPath, [eslintBin, '-c', path.join(tools, 'eslint.config.mjs'), ...process.argv.slice(2), '.'], {
    cwd: frontend,
  }),
);
