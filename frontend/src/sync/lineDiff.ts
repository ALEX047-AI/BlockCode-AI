/**
 * Построчное сравнение текстов (LCS). Нужен клиенту для ✎-строк, когда сервер недоступен, для слияния
 * «обе версии» в диалоге конфликта и для предпросмотра. Авторитетные `manual_edit_lines` даёт
 * backend (`POST …/blocks/check`, difflib); на типичных правках результаты совпадают.
 */

export type DiffOp = { tag: 'equal' | 'replace' | 'insert' | 'delete'; a1: number; a2: number; b1: number; b2: number };

/** Строки текста как в Python `str.splitlines()` для \n и \r\n (без пустого хвоста). */
export function splitLines(s: string): string[] {
  if (s === '') return [];
  const parts = s.split(/\r\n|\n|\r/);
  if (parts[parts.length - 1] === '') parts.pop();
  return parts;
}

/** Опкоды в стиле difflib.get_opcodes по наибольшей общей подпоследовательности. */
export function diffLines(a: string[], b: string[]): DiffOp[] {
  // Общие префикс и суффикс — дёшево и сокращает таблицу LCS.
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const A = a.slice(pre, a.length - suf);
  const B = b.slice(pre, b.length - suf);
  const n = A.length;
  const m = B.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // Пары совпадений.
  const matches: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      matches.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const ops: DiffOp[] = [];
  const push = (tag: DiffOp['tag'], a1: number, a2: number, b1: number, b2: number) => {
    if (a1 === a2 && b1 === b2) return;
    const last = ops[ops.length - 1];
    if (last && last.tag === tag && last.a2 === a1 && last.b2 === b1) {
      last.a2 = a2;
      last.b2 = b2;
      return;
    }
    ops.push({ tag, a1, a2, b1, b2 });
  };
  push('equal', 0, pre, 0, pre);
  let ai = 0;
  let bj = 0;
  for (const [mi, mj] of [...matches, [n, m] as [number, number]]) {
    if (ai < mi || bj < mj) {
      const tag = ai < mi && bj < mj ? 'replace' : ai < mi ? 'delete' : 'insert';
      push(tag, pre + ai, pre + mi, pre + bj, pre + mj);
    }
    if (mi < n) push('equal', pre + mi, pre + mi + 1, pre + mj, pre + mj + 1);
    ai = mi + 1;
    bj = mj + 1;
  }
  push('equal', a.length - suf, a.length, b.length - suf, b.length);
  return ops;
}

/** Номера строк `current` (с 1), вставленных или изменённых относительно `base` (как sync.changed_lines). */
export function changedLines(base: string, current: string): number[] {
  const out: number[] = [];
  for (const op of diffLines(splitLines(base), splitLines(current))) {
    if (op.tag === 'replace' || op.tag === 'insert') for (let k = op.b1; k < op.b2; k++) out.push(k + 1);
  }
  return out;
}

/**
 * Слияние «обе версии» для диалога конфликта: совпадающие строки — один раз, различающиеся участки —
 * сначала входящая версия (их), затем моя. Результат открывается для ручной правки, а не сохраняется молча.
 */
export function mergeBoth(theirs: string, mine: string): string {
  const a = splitLines(theirs);
  const b = splitLines(mine);
  const out: string[] = [];
  for (const op of diffLines(a, b)) {
    if (op.tag === 'equal') out.push(...a.slice(op.a1, op.a2));
    else {
      out.push(...a.slice(op.a1, op.a2));
      out.push(...b.slice(op.b1, op.b2));
    }
  }
  const trailing = mine.endsWith('\n') || theirs.endsWith('\n');
  return out.join('\n') + (trailing && out.length ? '\n' : '');
}
