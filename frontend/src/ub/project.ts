/**
 * Проект целиком: указатель определений (функции, методы, классы, типы) по всем файлам с кодом и поиск по
 * тексту. Разбор — тот же tree-sitter, что и для блоков, поэтому указатель работает для всех языков блоков.
 */
import { fromCode } from './fromCode';
import { langForPath } from './languages';
import { walk, type UBlock, type UDocument } from './model';

export type SymbolKind = 'function' | 'type';

export interface ProjectSymbol {
  name: string;
  kind: SymbolKind;
  file: string;
  /** Строка начала (с 1). */
  line: number;
  /** Заголовок блока (первая строка). */
  head: string;
  /** Имя владельца (класса), если определение вложено в тип. */
  owner?: string;
}

const TYPE_RE = /\b(?:class|struct|interface|enum|record|trait|type|union|object|protocol|impl)\s+(?:[A-Za-z_][\w]*\s+for\s+)?([A-Za-z_$][\w$]*)/;
const ARROW_RE = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/;
const GO_FUNC_RE = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/;
const FN_KW_RE = /\b(?:def|function|fn|fun|func|sub|procedure)\s+\*?\s*([A-Za-z_$][\w$]*)/;
const CALL_LIKE_RE = /([A-Za-z_$~][\w$]*)\s*(?:<[^<>()]*>)?\s*\(/;
const NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'sizeof', 'new', 'throw', 'using', 'lock', 'foreach']);

function headOf(b: UBlock): string {
  const first = b.parts[0];
  return (typeof first === 'string' ? first : '').split('\n').map((l) => l.trim()).find((l) => l && !l.startsWith('@') && !l.startsWith('//') && !l.startsWith('#')) ?? '';
}

/** Имя определения из заголовка блока (или null, если это не определение). */
export function definitionName(b: UBlock): { name: string; kind: SymbolKind } | null {
  const head = headOf(b);
  if (!head) return null;
  if (b.kind === 'type') {
    const m = TYPE_RE.exec(head);
    return m ? { name: m[1], kind: 'type' } : null;
  }
  if (b.kind === 'function') {
    const named = GO_FUNC_RE.exec(head) ?? FN_KW_RE.exec(head) ?? ARROW_RE.exec(head);
    // Без ключевого слова (C++, Java, C#): имя перед скобками, но не лямбда и не вызов через точку.
    const call = named || /->|=>/.test(head) ? null : CALL_LIKE_RE.exec(head);
    const m = named ?? (call && head[call.index - 1] !== '.' ? call : null);
    if (m && !NOT_NAMES.has(m[1])) return { name: m[1], kind: 'function' };
    return null;
  }
  if (b.kind === 'assign') {
    const m = ARROW_RE.exec(head);
    return m ? { name: m[1], kind: 'function' } : null;
  }
  return null;
}

/** Определения документа (вложенные тоже; у методов — имя класса-владельца). */
export function symbolsOf(doc: UDocument, file: string): ProjectSymbol[] {
  const out: ProjectSymbol[] = [];
  const owners = new Map<UBlock, string>();
  // Начала строк: номер строки по смещению — двоичным поиском.
  const starts = [0];
  for (let i = 0; i < doc.source.length; i++) if (doc.source.charCodeAt(i) === 10) starts.push(i + 1);
  const lineOf = (off: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  for (const { block, parent } of walk(doc.root)) {
    const def = definitionName(block);
    const owner = parent ? owners.get(parent) : undefined;
    if (def) {
      out.push({ ...def, file, line: block.origin ? lineOf(block.origin.start) : 1, head: headOf(block), owner });
      if (def.kind === 'type') owners.set(block, def.name);
    } else if (owner) owners.set(block, owner);
  }
  return out;
}

export interface IndexedFile {
  file: string;
  version: string;
  lines: string[];
  symbols: ProjectSymbol[];
  /** Разбор не удался (язык не загрузился и т. п.): файл ищется только по тексту. */
  failed?: boolean;
}

export interface ProjectIndex {
  files: Map<string, IndexedFile>;
}

/**
 * Обновить указатель: разбираются только новые и изменённые файлы (по версии); удалённые выбрасываются.
 * read — текст файла (из открытой модели или с сервера).
 */
export async function updateIndex(
  prev: ProjectIndex | null,
  files: { path: string; version: string }[],
  read: (path: string) => Promise<string>,
  opts: { concurrency?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<ProjectIndex> {
  const next = new Map<string, IndexedFile>();
  const todo: { path: string; version: string }[] = [];
  for (const f of files) {
    if (!langForPath(f.path)) continue;
    const old = prev?.files.get(f.path);
    if (old && old.version === f.version) next.set(f.path, old);
    else todo.push(f);
  }
  let done = 0;
  const work = async (f: { path: string; version: string }) => {
    const spec = langForPath(f.path)!;
    let text = '';
    try {
      text = await read(f.path);
      const doc = await fromCode(text, spec);
      next.set(f.path, { file: f.path, version: f.version, lines: text.split('\n'), symbols: symbolsOf(doc, f.path) });
    } catch {
      next.set(f.path, { file: f.path, version: f.version, lines: text.split('\n'), symbols: [], failed: true });
    }
    opts.onProgress?.(++done, todo.length);
  };
  const queue = [...todo];
  const n = Math.max(1, opts.concurrency ?? 6);
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) await work(f);
  }));
  return { files: next };
}

/** Определения с данным именем (точное совпадение). */
export function findDefinitions(index: ProjectIndex, name: string): ProjectSymbol[] {
  const out: ProjectSymbol[] = [];
  for (const f of index.files.values()) for (const s of f.symbols) if (s.name === name) out.push(s);
  return out.sort((a, b) => (a.kind === b.kind ? a.file.localeCompare(b.file) || a.line - b.line : a.kind === 'type' ? -1 : 1));
}

export interface TextHit {
  file: string;
  line: number;
  text: string;
}

export interface SearchResult {
  symbols: ProjectSymbol[];
  hits: TextHit[];
  /** Совпадений в тексте больше, чем показано. */
  more: boolean;
}

/** Поиск: определения по части имени (сначала начинающиеся с запроса) и строки, содержащие запрос. */
export function searchProject(index: ProjectIndex, query: string, limit = 200): SearchResult {
  const q = query.trim();
  if (!q) return { symbols: [], hits: [], more: false };
  const ql = q.toLowerCase();
  const symbols: ProjectSymbol[] = [];
  const hits: TextHit[] = [];
  let more = false;
  const files = [...index.files.values()].sort((a, b) => a.file.localeCompare(b.file));
  for (const f of files) {
    for (const s of f.symbols) if (s.name.toLowerCase().includes(ql)) symbols.push(s);
    for (let i = 0; i < f.lines.length; i++) {
      if (!f.lines[i].toLowerCase().includes(ql)) continue;
      if (hits.length >= limit) {
        more = true;
        break;
      }
      hits.push({ file: f.file, line: i + 1, text: f.lines[i].trim() });
    }
  }
  const starts = (s: ProjectSymbol) => (s.name.toLowerCase().startsWith(ql) ? 0 : 1);
  symbols.sort((a, b) => starts(a) - starts(b) || a.name.length - b.name.length || a.file.localeCompare(b.file));
  return { symbols: symbols.slice(0, 100), hits, more };
}

/** Число строк и определений в указателе. */
export function indexStats(index: ProjectIndex): { files: number; lines: number; symbols: number } {
  let lines = 0;
  let symbols = 0;
  for (const f of index.files.values()) {
    lines += f.lines.length;
    symbols += f.symbols.length;
  }
  return { files: index.files.size, lines, symbols };
}
