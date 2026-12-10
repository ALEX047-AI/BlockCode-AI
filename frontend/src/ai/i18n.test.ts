/** Строки AI-модуля: паритет RU/EN, плейсхолдеры, каждый ключ из кода существует; AiChip показывает реальный статус. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { aiEn, aiRu } from './i18n';
import { FEATURES } from './connection/model';

type D = { [k: string]: string | D };
function flat(d: D, p = ''): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, v] of Object.entries(d)) {
    const key = p ? `${p}.${k}` : k;
    if (typeof v === 'string') m.set(key, v);
    else for (const [a, b] of flat(v, key)) m.set(a, b);
  }
  return m;
}

const ru = flat(aiRu as unknown as D);
const en = flat(aiEn as unknown as D);
const here = path.dirname(fileURLToPath(import.meta.url));

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = path.join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.tsx?$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}

describe('i18n AI-модуля', () => {
  it('RU и EN: одинаковые ключи и плейсхолдеры, без пустых строк', () => {
    expect([...ru.keys()].filter((k) => !en.has(k))).toEqual([]);
    expect([...en.keys()].filter((k) => !ru.has(k))).toEqual([]);
    const vars = (s: string) => [...s.matchAll(/{{(\w+)}}/g)].map((m) => m[1]).sort().join(',');
    for (const [k, v] of ru) {
      expect(v.trim(), k).not.toBe('');
      expect(vars(en.get(k) ?? ''), k).toBe(vars(v));
    }
  });

  it('каждый статический ключ tr(…) и t("ai:…") есть в словаре; перечисления покрыты', () => {
    const src = [...files(here), path.join(here, '..', 'shell', 'AiChip.tsx')];
    const missing: string[] = [];
    let n = 0;
    for (const f of src) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/\btr\(\s*'([a-zA-Z0-9_.]+)'|'ai:([a-zA-Z0-9_.]+)'/g)) {
        const key = m[1] ?? m[2];
        n++;
        if (!ru.has(key)) missing.push(`${path.basename(f)}: ${key}`);
      }
    }
    expect(n).toBeGreaterThan(250);
    expect(missing).toEqual([]);
    const statuses = ['unconfigured', 'connecting', 'ok', 'invalid_key', 'unreachable', 'model_unavailable', 'rate_limited', 'network_error', 'timeout', 'provider_error', 'disabled'];
    for (const s of statuses) {
      expect(ru.has(`status.title.${s}`), s).toBe(true);
      expect(ru.has(`status.short.${s}`), s).toBe(true);
      expect(ru.has(`status.desc.${s}`), s).toBe(true);
    }
    for (const f of FEATURES) expect(ru.has(`feature.${f}`), f).toBe(true);
    for (const k of ['local', 'custom_server', 'external']) {
      expect(ru.has(`kind.${k}`)).toBe(true);
      expect(ru.has(`conn.route.${k}`)).toBe(true);
      expect(ru.has(`conn.kindDesc.${k}`)).toBe(true);
    }
    for (const s of ['pending', 'applied', 'partially_applied', 'rejected', 'reverted', 'conflict']) expect(ru.has(`cs.status.${s}`)).toBe(true);
    for (const s of ['reachability', 'auth', 'model', 'generation']) expect(ru.has(`test.stage.${s}`)).toBe(true);
  });
});
