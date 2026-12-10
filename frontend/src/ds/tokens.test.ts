/** Правило «только токены»: scripts/check-tokens.mjs проходит на src и ловит цветовые литералы. */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const script = path.join(root, 'scripts', 'check-tokens.mjs');

function run(dir?: string): { code: number; out: string } {
  try {
    const out = execFileSync(process.execPath, dir ? [script, dir] : [script], {
      cwd: root,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 20_000,
      env: { PATH: process.env.PATH ?? '' },
    });
    return { code: 0, out };
  } catch (e) {
    const err = e as { status: number; stderr: string };
    return { code: err.status, out: err.stderr };
  }
}

describe('check:tokens', () => {
  it('src не содержит цветовых литералов вне tokens.css/tokens.json', () => {
    const r = run();
    expect(r.out).toContain('ок');
    expect(r.code).toBe(0);
  });

  it('находит hex-литералы и функции rgb/hsl, игнорируя комментарии', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bc-tokens-'));
    // Литералы собираются из частей, чтобы сам тест не нарушал правило.
    const hash = '#';
    writeFileSync(path.join(dir, 'a.css'), `.a { color: ${hash}ff0000; }\n/* ${hash}fff — в комментарии */\n.b { color: var(--fg); }\n`);
    writeFileSync(path.join(dir, 'b.tsx'), `const s = { background: '${'hs'}l(10, 20%, 30%)' };\n`);
    const r = run(dir);
    rmSync(dir, { recursive: true, force: true });
    expect(r.code).toBe(1);
    expect(r.out).toContain('a.css:1');
    expect(r.out).toContain('b.tsx:1');
    expect(r.out).not.toContain('a.css:2');
  });
});
