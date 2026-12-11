/**
 * Клиентский генератор Python из рабочего пространства Blockly (формат `Blockly.serialization.workspaces.save`).
 *
 * Это построчный перенос эталонного генератора backend `backend/blockcode/blocks/blocks2py.py`: оба обязаны
 * давать побайтно одинаковый текст (контроль — эталонные пары `backend/tests/fixtures/blocks/*.json → *.py`,
 * тест `generator.test.ts`). Генератор работает над JSON-сериализацией, а не над живыми блоками: так он
 * детерминирован, тестируется без DOM и даёт карту строк собственным обходом (без STATEMENT_PREFIX-маркеров).
 *
 * Правила оформления — docs/OPE/BLOCK_CODE_SYNC.md §2. Python-специфика (repr чисел, isprintable,
 * splitlines, str()) эмулируется явными функциями ниже.
 */

/* ------------------------------------------------------------------ типы */

export interface BlockJson {
  type?: string;
  id?: string;
  x?: number;
  y?: number;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: BlockJson; shadow?: BlockJson } | null | undefined>;
  next?: { block?: BlockJson } | null;
  extraState?: unknown;
  icons?: { comment?: { text?: unknown } } & Record<string, unknown>;
  [key: string]: unknown;
}

export interface WorkspaceJson {
  blocks?: { languageVersion?: number; blocks?: BlockJson[] } | BlockJson[];
  variables?: { name?: string; id?: string; type?: string }[];
  [key: string]: unknown;
}

export interface GenSourceMapEntry {
  block_id: string;
  line: number;
  end_line: number;
}

export interface GenWarning {
  block_id: string | null;
  code: string;
  message: string;
}

export interface GenResult {
  code: string;
  source_map: GenSourceMapEntry[];
  warnings: GenWarning[];
  requires: string[];
}

/* ---------------------------------------------------------- приоритеты */

// Приоритеты операций Python (чем больше, тем сильнее связывает).
export const TUPLE = 0, TERNARY = 1, OR = 2, AND = 3, NOT = 4, CMP = 5, BOR = 6, BXOR = 7, BAND = 8,
  SHIFT = 9, ADD = 10, MUL = 11, UNARY = 12, POW = 13, ATOM = 14;

const ARITH: Record<string, [string, number]> = {
  ADD: ['+', ADD], MINUS: ['-', ADD], MULTIPLY: ['*', MUL], DIVIDE: ['/', MUL], POWER: ['**', POW],
};
const BINOPS: Record<string, [string, number]> = {
  FLOORDIV: ['//', MUL], MODULO: ['%', MUL], MATMUL: ['@', MUL], LSHIFT: ['<<', SHIFT], RSHIFT: ['>>', SHIFT],
  BITOR: ['|', BOR], BITXOR: ['^', BXOR], BITAND: ['&', BAND],
};
const CMP_OPS: Record<string, string> = {
  EQ: '==', NEQ: '!=', LT: '<', LTE: '<=', GT: '>', GTE: '>=', IN: 'in', NOT_IN: 'not in', IS: 'is', IS_NOT: 'is not',
};
const AUG_OPS: Record<string, string> = Object.fromEntries(
  Object.entries({ ...ARITH, ...BINOPS }).map(([k, v]) => [k, `${v[0]}=`]),
);
const MATH_SINGLE: Record<string, string> = { ROOT: 'math.sqrt', LN: 'math.log', LOG10: 'math.log10', EXP: 'math.exp' };
/** Blockly SNAP_ANGLE: сортировка верхних блоков как getTopBlocks(true). */
const TOP_SORT_OFFSET = Math.sin(15 * (Math.PI / 180));

export const DEF_TYPES = new Set(['procedures_defnoreturn', 'procedures_defreturn', 'bc_function', 'bc_method', 'bc_class']);
export const VALUE_TYPES = new Set([
  'variables_get', 'bc_name', 'logic_boolean', 'logic_null', 'logic_negate', 'logic_operation', 'logic_compare',
  'bc_compare', 'bc_compare_chain', 'math_number', 'bc_literal', 'math_arithmetic', 'math_modulo', 'bc_binop',
  'math_single', 'text', 'bc_text_multiline', 'text_join', 'bc_fstring', 'lists_create_with', 'bc_subscript', 'bc_slice',
  'bc_dict', 'bc_tuple', 'logic_ternary', 'procedures_callreturn', 'bc_call', 'bc_input', 'bc_attribute', 'bc_ai_prompt',
  'bc_api_request',
]);

/* ------------------------------------------------- эмуляция Python */

const NON_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;

/** str.isprintable() для одного символа (кодовой точки). */
export function isPrintable(ch: string): boolean {
  if (ch === ' ') return true;
  return !NON_PRINTABLE.test(ch);
}

function hex(n: number, width: number): string {
  return n.toString(16).padStart(width, '0');
}

export function pyEscape(s: string, quote: string): string {
  let out = '';
  for (const ch of s) {
    if (ch === '\\') out += '\\\\';
    else if (ch === quote) out += '\\' + quote;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else if (!isPrintable(ch)) {
      const code = ch.codePointAt(0) ?? 0;
      out += code < 0x100 ? `\\x${hex(code, 2)}` : code < 0x10000 ? `\\u${hex(code, 4)}` : `\\U${hex(code, 8)}`;
    } else out += ch;
  }
  return out;
}

/** Строковый литерал: двойные кавычки, если в тексте нет `"` или есть оба вида кавычек. */
export function pyStrLiteral(s: string): string {
  const q = s.includes('"') && !s.includes("'") ? "'" : '"';
  return q + pyEscape(s, q) + q;
}

/** repr(float) Python: кратчайшее представление, экспонента при exp < -4 или exp >= 16. */
export function pyFloatRepr(v: number): string {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const sign = v < 0 ? '-' : '';
  const [mant, expStr] = Math.abs(v).toExponential().split('e');
  const exp = Number(expStr);
  const digits = mant.replace('.', '');
  if (exp < -4 || exp >= 16) {
    const m = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const e = Math.abs(exp).toString().padStart(2, '0');
    return `${sign}${m}e${exp < 0 ? '-' : '+'}${e}`;
  }
  let body: string;
  if (exp < 0) body = `0.${'0'.repeat(-exp - 1)}${digits}`;
  else if (digits.length <= exp + 1) body = `${digits}${'0'.repeat(exp + 1 - digits.length)}.0`;
  else body = `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}`;
  return sign + body;
}

/** str(value) Python для значений JSON. */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return Number.isInteger(v) && Math.abs(v) < 2 ** 53 ? String(v) : pyFloatRepr(v);
  if (typeof v === 'string') return v;
  return JSON.stringify(v);
}

/** Истинность значения в смысле Python. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === '') return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v as object).length > 0;
  return true;
}

/** int(x or 0). */
function pyInt(v: unknown): number {
  if (!truthy(v)) return 0;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
}

export function formatNumber(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'True' : 'False';
  if (typeof value === 'string') {
    const isFloat = /[.eE]/.test(value);
    const s = value.trim().replace(/_/g, '');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(s) && !/^[+-]?(inf|infinity|nan)$/i.test(s)) return '0';
    if (!isFloat && !/^[+-]?\d+$/.test(s)) return '0';
    const n = Number(s.replace(/infinity|inf/i, 'Infinity').replace(/nan/i, 'NaN'));
    if (!isFloat) return BigInt(s).toString();
    return formatFloat(n);
  }
  if (typeof value === 'number') {
    if (Number.isInteger(value) && Math.abs(value) < 2 ** 53) return String(value);
    return formatFloat(value);
  }
  return '0';
}

function formatFloat(v: number): string {
  if (Number.isFinite(v) && Number.isInteger(v) && Math.abs(v) < 2 ** 53) return String(Object.is(v, -0) ? 0 : v);
  if (Number.isNaN(v)) return 'float("nan")';
  if (!Number.isFinite(v)) return v > 0 ? 'float("inf")' : '-float("inf")';
  return pyFloatRepr(v);
}

export function commentLine(text: string): string {
  if (text === '') return '#';
  if ('!:#'.includes(text[0])) return '#' + text;
  return '# ' + text;
}

/** Docstring в тройных кавычках, если текст это позволяет, иначе — обычный литерал. */
export function docstringLiteral(text: string): string {
  let unsafe = text.includes('"""') || text.endsWith('"') || text.includes('\\') || text.includes('\r');
  if (!unsafe) {
    for (const ch of text) {
      if (!isPrintable(ch) && ch !== '\n' && ch !== '\t') {
        unsafe = true;
        break;
      }
    }
  }
  return unsafe ? pyStrLiteral(text) : '"""' + text + '"""';
}

/** str.splitlines() Python (без сохранения разделителей). */
export function pySplitLines(s: string): string[] {
  // Управляющие символы \x1c–\x1e — разделители строк Python (str.splitlines), они нужны намеренно.
  // eslint-disable-next-line no-control-regex
  const parts = s.split(/\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/);
  if (parts.length && parts[parts.length - 1] === '') parts.pop();
  return parts;
}

// \x1c–\x1f — пробельные символы Python (str.strip), включены намеренно.
// eslint-disable-next-line no-control-regex
const PY_WS = /^[\s\x1c-\x1f\x85]+|[\s\x1c-\x1f\x85]+$/g;
function pyStrip(s: string): string {
  return s.replace(PY_WS, '');
}
function pyRstrip(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\s\x1c-\x1f\x85]+$/, '');
}

/* ------------------------------------------------------------- обход */

function isBlock(v: unknown): v is BlockJson {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function topBlocks(workspace: WorkspaceJson | null | undefined): BlockJson[] {
  if (!workspace || !truthy(workspace)) return [];
  const container = workspace.blocks ?? {};
  const raw = Array.isArray(container) ? container : (container as { blocks?: BlockJson[] }).blocks;
  let blocks = (raw ?? []).filter(isBlock);
  if (blocks.length && blocks.every((b) => typeof b.x === 'number' && typeof b.y === 'number')) {
    blocks = blocks
      .map((b, i) => ({ b, i, k: (b.y as number) + TOP_SORT_OFFSET * (b.x as number) }))
      .sort((a, c) => a.k - c.k || a.i - c.i)
      .map((e) => e.b);
  }
  return blocks;
}

export function chain(block: BlockJson | null | undefined): BlockJson[] {
  const out: BlockJson[] = [];
  let cur: BlockJson | null | undefined = block;
  while (isBlock(cur)) {
    out.push(cur);
    cur = isBlock(cur.next) ? cur.next.block : undefined;
  }
  return out;
}

export function isStatementInput(name: string): boolean {
  return (
    ['DO', 'ELSE', 'STACK', 'BODY', 'FINALLY'].includes(name) ||
    (name.slice(0, 2) === 'DO' && /^\d+$/.test(name.slice(2))) ||
    (name.startsWith('HANDLER') && /^\d+$/.test(name.slice(7)))
  );
}

/** Все блоки рабочего пространства: [блок, родитель | null, инструкция?] в порядке обхода backend. */
export function iterBlocks(workspace: WorkspaceJson | null | undefined): [BlockJson, BlockJson | null, boolean][] {
  const out: [BlockJson, BlockJson | null, boolean][] = [];
  const stack: [BlockJson, BlockJson | null, boolean][] = [];
  for (const top of topBlocks(workspace)) for (const b of chain(top)) stack.push([b, null, !VALUE_TYPES.has(b.type ?? '')]);
  while (stack.length) {
    const item = stack.shift() as [BlockJson, BlockJson | null, boolean];
    out.push(item);
    const [b] = item;
    const children: [BlockJson, BlockJson | null, boolean][] = [];
    for (const [name, inp] of Object.entries(b.inputs ?? {})) {
      const child = inp?.block;
      if (!isBlock(child)) continue;
      if (VALUE_TYPES.has(child.type ?? '') && !isStatementInput(name)) children.push([child, b, false]);
      else for (const c of chain(child)) children.push([c, b, true]);
    }
    stack.unshift(...children);
  }
  return out;
}

function isDef(b: BlockJson): boolean {
  if (DEF_TYPES.has(b.type ?? '')) return true;
  if (b.type === 'bc_raw_python') {
    const first = pyStr((b.fields ?? {}).CODE ?? '').replace(/^\s+/, '');
    return ['def ', 'class ', '@', 'async def '].some((p) => first.startsWith(p));
  }
  return false;
}

function isImport(b: BlockJson): boolean {
  return b.type === 'bc_import' || b.type === 'bc_from_import';
}

/* ------------------------------------------------------------ генератор */

type Expr = [string, number];
type SmapSlot = GenSourceMapEntry | { block_id?: undefined; line: number; end_line: number } | null;

class Gen {
  private vars = new Map<string, string>();
  lines: string[] = [];
  smap: SmapSlot[] = [];
  warnings: GenWarning[] = [];
  requires = new Set<string>();

  constructor(private workspace: WorkspaceJson) {
    for (const v of workspace.variables ?? []) {
      if (isBlock(v as unknown)) this.vars.set(String(v.id), v.name as string);
    }
  }

  /* ----------------------------------------------------------- helpers */
  warn(block: BlockJson | null, code: string, message: string): void {
    this.warnings.push({ block_id: (block?.id as string | undefined) ?? null, code, message });
  }

  nextLine(): number {
    return this.lines.length + 1;
  }

  emit(text: string, level: number): number {
    const [first, ...rest] = text.split('\n');
    this.lines.push(first ? '    '.repeat(level) + first : '');
    this.lines.push(...rest);
    return this.lines.length;
  }

  field(block: BlockJson, name: string, dflt: unknown = ''): unknown {
    const fields = truthy(block.fields) ? (block.fields as Record<string, unknown>) : {};
    return name in fields ? fields[name] : dflt;
  }

  fstr(block: BlockJson, name: string, dflt: unknown = ''): string {
    return pyStr(this.field(block, name, dflt));
  }

  extra(block: BlockJson): Record<string, unknown> {
    const es = block.extraState;
    return isBlock(es) ? (es as Record<string, unknown>) : {};
  }

  child(block: BlockJson, name: string): BlockJson | null {
    const inputs = truthy(block.inputs) ? block.inputs ?? {} : {};
    const inp = inputs[name];
    const b = isBlock(inp) ? inp.block : undefined;
    return isBlock(b) ? b : null;
  }

  varName(block: BlockJson, name = 'VAR'): string {
    const f = this.field(block, name, null);
    if (isBlock(f)) {
      const id = (f as Record<string, unknown>).id;
      if (typeof id === 'string' && this.vars.has(id)) return pyStr(this.vars.get(id));
      const n = (f as Record<string, unknown>).name;
      if (truthy(n)) return pyStr(n);
    } else if (typeof f === 'string') {
      const v = this.vars.get(f);
      return pyStr(truthy(v) ? v : f);
    }
    this.warn(block, 'unknown_variable', 'Переменная блока не найдена в рабочем пространстве');
    return '_';
  }

  /* ------------------------------------------------------- выражения */
  sub(block: BlockJson, name: string, minPrec: number, line: number, dflt = 'None'): string {
    const c = this.child(block, name);
    if (c === null) {
      this.warn(block, 'empty_input', `Пустой вход ${name}: подставлено ${dflt}`);
      return dflt;
    }
    const [code, prec] = this.expr(c, line);
    return prec < minPrec ? `(${code})` : code;
  }

  opt(block: BlockJson, name: string, minPrec: number, line: number): string | null {
    return this.child(block, name) !== null ? this.sub(block, name, minPrec, line) : null;
  }

  expr(block: BlockJson, line: number): Expr {
    this.smap.push({ block_id: block.id as string, line, end_line: line });
    const t = block.type ?? '';
    const fn = EXPRS[t];
    if (!fn) {
      this.warn(block, 'unknown_block', `Неизвестный блок-выражение ${t}`);
      return ['None', ATOM];
    }
    return fn(this, block, line);
  }

  binary(b: BlockJson, op: string, prec: number, line: number, a = 'A', c = 'B'): Expr {
    if (prec === POW) return [`${this.sub(b, a, POW + 1, line, '0')} ** ${this.sub(b, c, UNARY, line, '0')}`, POW];
    return [`${this.sub(b, a, prec, line, '0')} ${op} ${this.sub(b, c, prec + 1, line, '0')}`, prec];
  }

  items(b: BlockJson, line: number, prefix = 'ADD'): string[] {
    const n = pyInt(this.extra(b).itemCount);
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(this.sub(b, `${prefix}${i}`, TERNARY, line));
    return out;
  }

  args(b: BlockJson, line: number, n: number, keywords: string[]): string {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(this.sub(b, `ARG${i}`, TERNARY, line));
    keywords.forEach((k, j) => out.push(`${k}=${this.sub(b, `KW${j}`, TERNARY, line)}`));
    return out.join(', ');
  }

  callReturn(b: BlockJson, line: number): Expr {
    const es = this.extra(b);
    const name = truthy(es.name) ? pyStr(es.name) : this.fstr(b, 'NAME', '_');
    const params = Array.isArray(es.params) ? es.params : [];
    return [`${name}(${this.args(b, line, params.length, [])})`, ATOM];
  }

  /* ------------------------------------------------------ инструкции */
  body(first: BlockJson | null, level: number, kind = 'block'): void {
    const blocks = chain(first);
    if (!blocks.some((b) => b.type !== 'bc_comment')) {
      for (const b of blocks) this.stmt(b, level);
      this.emit('pass', level);
      return;
    }
    this.sequence(blocks, level, kind);
  }

  sequence(blocks: BlockJson[], level: number, kind: string): void {
    const blank = kind === 'module' ? 2 : kind === 'class' ? 1 : 0;
    const units: BlockJson[][] = [];
    let pending: BlockJson[] = [];
    for (const b of blocks) {
      pending.push(b);
      if (b.type !== 'bc_comment') {
        units.push(pending);
        pending = [];
      }
    }
    if (pending.length) units.push(pending);
    let prev: BlockJson | null = null;
    for (const unit of units) {
      const main = unit[unit.length - 1];
      if (prev !== null && blank) {
        let n = 0;
        if (isDef(main) || isDef(prev)) n = blank;
        else if (
          kind === 'module' &&
          (prev.type === 'bc_docstring' || (isImport(prev) && !isImport(main) && main.type !== 'bc_comment'))
        )
          n = 1;
        for (let i = 0; i < n; i++) this.emit('', 0);
      }
      for (const b of unit) this.stmt(b, level, kind);
      prev = main;
    }
  }

  stmt(b: BlockJson, level: number, kind = 'block'): void {
    const t = b.type ?? '';
    const icons = truthy(b.icons) ? (b.icons as Record<string, unknown>) : {};
    const cIcon = icons.comment;
    let comment: unknown = truthy(cIcon) && isBlock(cIcon) ? (cIcon as Record<string, unknown>).text : undefined;
    if (typeof comment === 'string' && comment.includes('\n')) {
      for (const ln of comment.split('\n')) this.emit(commentLine(ln), level);
      comment = undefined;
    }
    const idx = this.smap.length;
    this.smap.push(null);
    const start = this.nextLine();
    const fn = STMTS[t];
    if (fn) fn(this, b, level, kind);
    else if (VALUE_TYPES.has(t)) {
      const [code] = this.expr(b, start);
      this.emit(code, level);
    } else {
      this.warn(b, 'unknown_block', `Неизвестный блок ${t}`);
      this.emit(`# блок ${t} не поддерживается генератором`, level);
    }
    if (typeof comment === 'string' && comment !== '' && start <= this.lines.length) {
      this.lines[start - 1] += '  ' + commentLine(comment);
    }
    this.smap[idx] = { block_id: b.id as string, line: start, end_line: Math.max(start, this.lines.length) };
  }

  simple(level: number, build: (ln: number) => string): void {
    const line = this.nextLine();
    this.emit(build(line), level);
  }

  procedure(b: BlockJson, level: number): void {
    const rawParams = this.extra(b).params;
    const params = (Array.isArray(rawParams) ? rawParams : []).filter(isBlock).map((p) => pyStr((p as Record<string, unknown>).name));
    this.emit(`def ${this.fstr(b, 'NAME', 'procedure')}(${params.join(', ')}):`, level);
    const ret = this.child(b, 'RETURN');
    const stack = this.child(b, 'STACK');
    if (ret === null) {
      this.body(stack, level + 1, 'function');
      return;
    }
    if (stack !== null) this.sequence(chain(stack), level + 1, 'function');
    const ln = this.nextLine();
    this.emit('return ' + this.sub(b, 'RETURN', TUPLE, ln), level + 1);
  }

  decorators(b: BlockJson, level: number): void {
    const raw = this.field(b, 'DECORATORS', '');
    for (const dec of pySplitLines(truthy(raw) ? pyStr(raw) : '')) {
      if (pyStrip(dec)) this.emit('@' + pyStrip(dec).replace(/^@+/, ''), level);
    }
  }

  functionDef(b: BlockJson, level: number): void {
    this.decorators(b, level);
    const rawRet = this.field(b, 'RETURNS', '');
    const returns = pyStrip(truthy(rawRet) ? pyStr(rawRet) : '');
    this.emit(`def ${this.fstr(b, 'NAME', 'f')}(${this.fstr(b, 'PARAMS', '')})` + (returns ? ` -> ${returns}` : '') + ':', level);
    this.body(this.child(b, 'STACK'), level + 1, 'function');
  }

  rawLines(text: string, level: number, verbatim: Set<number>): void {
    text.split('\n').forEach((ln, i) => {
      if (i > 0 && verbatim.has(i)) this.lines.push(ln);
      else this.emit(!pyStrip(ln) ? pyRstrip(ln) : ln, level);
    });
  }

  /* ------------------------------------------------------------ модуль */
  generate(): GenResult {
    const blocks: BlockJson[] = [];
    for (const top of topBlocks(this.workspace)) blocks.push(...chain(top));
    if (blocks.length) this.sequence(blocks, 0, 'module');
    this.addRequires(blocks);
    let code = this.lines.join('\n');
    if (code) code += '\n';
    const smap = this.smap.filter((e): e is GenSourceMapEntry => !!e && truthy(e.block_id));
    return { code, source_map: smap, warnings: this.warnings, requires: [...this.requires].sort() };
  }

  addRequires(blocks: BlockJson[]): void {
    const present = new Set<string>();
    for (const b of blocks) {
      if (b.type === 'bc_import') {
        for (const p of this.fstr(b, 'NAMES', '').split(',')) present.add(pyStrip(p).split(' ')[0]);
      }
    }
    const missing = [...this.requires].filter((m) => !present.has(m)).sort();
    if (!missing.length) return;
    let at = 0;
    if (blocks.length && blocks[0].type === 'bc_docstring') {
      const e = this.smap.find((s) => s && s.block_id === blocks[0].id);
      at = e ? e.end_line : 0;
    }
    const added = missing.map((m) => `import ${m}`);
    if (at > 0) added.unshift('');
    const rest = this.lines.slice(at);
    if (rest.length && pyStrip(rest[0]) && !rest[0].startsWith('import ') && !rest[0].startsWith('from ')) added.push('');
    this.lines.splice(at, 0, ...added);
    for (const e of this.smap) {
      if (e && e.line > at) {
        e.line += added.length;
        e.end_line += added.length;
      }
    }
  }
}

/* ------------------------------------------------- таблица выражений */

type ExprFn = (g: Gen, b: BlockJson, line: number) => Expr;

const logicCompare: ExprFn = (g, b, line) => {
  const op = CMP_OPS[g.fstr(b, 'OP', 'EQ')] ?? '==';
  return [`${g.sub(b, 'A', CMP + 1, line)} ${op} ${g.sub(b, 'B', CMP + 1, line)}`, CMP];
};

const EXPRS: Record<string, ExprFn> = {
  variables_get: (g, b) => [g.varName(b), ATOM],
  bc_name: (g, b) => [g.fstr(b, 'NAME', '_') || '_', ATOM],
  logic_boolean: (g, b) => [g.field(b, 'BOOL') === 'FALSE' ? 'False' : 'True', ATOM],
  logic_null: () => ['None', ATOM],
  logic_negate: (g, b, line) => ['not ' + g.sub(b, 'BOOL', NOT, line, 'True'), NOT],
  logic_operation: (g, b, line) => {
    const [op, prec] = g.field(b, 'OP') === 'OR' ? ['or', OR] : ['and', AND];
    return [`${g.sub(b, 'A', prec, line, 'False')} ${op} ${g.sub(b, 'B', prec + 1, line, 'False')}`, prec];
  },
  logic_compare: logicCompare,
  bc_compare: logicCompare,
  bc_compare_chain: (g, b, line) => {
    const rawOps = g.extra(b).ops;
    const ops = Array.isArray(rawOps) ? rawOps : [];
    const parts = [g.sub(b, 'A0', CMP + 1, line)];
    ops.forEach((op, i) => {
      parts.push(CMP_OPS[String(op)] ?? '==');
      parts.push(g.sub(b, `A${i + 1}`, CMP + 1, line));
    });
    return [parts.join(' '), CMP];
  },
  logic_ternary: (g, b, line) => [
    `${g.sub(b, 'THEN', OR, line)} if ${g.sub(b, 'IF', OR, line, 'False')} else ${g.sub(b, 'ELSE', TERNARY, line)}`,
    TERNARY,
  ],
  math_number: (g, b) => {
    const code = formatNumber(g.field(b, 'NUM', 0));
    return [code, code.startsWith('-') ? UNARY : ATOM];
  },
  bc_literal: (g, b) => {
    const code = g.fstr(b, 'CODE', 'None') || 'None';
    return [code, code.startsWith('-') ? UNARY : ATOM];
  },
  math_arithmetic: (g, b, line) => {
    const [op, prec] = ARITH[g.fstr(b, 'OP', 'ADD')] ?? ARITH.ADD;
    return g.binary(b, op, prec, line);
  },
  math_modulo: (g, b, line) => g.binary(b, '%', MUL, line, 'DIVIDEND', 'DIVISOR'),
  bc_binop: (g, b, line) => {
    const [op, prec] = BINOPS[g.fstr(b, 'OP', 'FLOORDIV')] ?? BINOPS.FLOORDIV;
    return g.binary(b, op, prec, line);
  },
  math_single: (g, b, line) => {
    const op = g.fstr(b, 'OP', 'NEG');
    if (op === 'NEG') return ['-' + g.sub(b, 'NUM', UNARY, line, '0'), UNARY];
    if (op === 'ABS') return [`abs(${g.sub(b, 'NUM', TERNARY, line, '0')})`, ATOM];
    if (op === 'POW10') return ['10 ** ' + g.sub(b, 'NUM', UNARY, line, '0'), POW];
    g.requires.add('math');
    return [`${MATH_SINGLE[op] ?? 'math.sqrt'}(${g.sub(b, 'NUM', TERNARY, line, '0')})`, ATOM];
  },
  text: (g, b) => [pyStrLiteral(g.fstr(b, 'TEXT', '')), ATOM],
  bc_text_multiline: (g, b) => [docstringLiteral(g.fstr(b, 'TEXT', '')), ATOM],
  text_join: (g, b, line) => {
    const n = pyInt(g.extra(b).itemCount);
    const items: string[] = [];
    for (let i = 0; i < n; i++) items.push(`str(${g.sub(b, `ADD${i}`, TERNARY, line, pyStrLiteral(''))})`);
    if (!items.length) return ['""', ATOM];
    return [items.join(' + '), items.length === 1 ? ATOM : ADD];
  },
  bc_fstring: (g, b, line) => {
    const rawParts = g.extra(b).parts;
    const parts = Array.isArray(rawParts) ? rawParts : [];
    const rendered: [boolean, string, Record<string, unknown>][] = [];
    parts.forEach((part, i) => {
      if (isBlock(part) && truthy((part as Record<string, unknown>).expr)) {
        rendered.push([true, g.sub(b, `EXPR${i}`, TERNARY, line), part as Record<string, unknown>]);
      } else {
        const text = isBlock(part) ? ((part as Record<string, unknown>).text ?? '') : pyStr(part);
        rendered.push([false, pyStr(text), {}]);
      }
    });
    const q = rendered.some(([isE, code]) => isE && code.includes('"')) ? "'" : '"';
    let out = 'f' + q;
    for (const [isE, code, part] of rendered) {
      if (!isE) {
        out += pyEscape(code, q).replace(/{/g, '{{').replace(/}/g, '}}');
        continue;
      }
      const inner = code.startsWith('{') ? ' ' + code : code;
      const conv = part.conversion;
      const spec = part.format_spec;
      out +=
        '{' + inner + (conv === 'r' || conv === 's' || conv === 'a' ? `!${conv}` : '') +
        (spec !== null && spec !== undefined ? `:${pyStr(spec)}` : '') + '}';
    }
    return [out + q, ATOM];
  },
  lists_create_with: (g, b, line) => ['[' + g.items(b, line).join(', ') + ']', ATOM],
  bc_tuple: (g, b, line) => {
    const items = g.items(b, line);
    const body = items.length === 1 ? items[0] + ',' : items.join(', ');
    if (truthy(g.extra(b).bare) && items.length) return [body, TUPLE];
    return ['(' + body + ')', ATOM];
  },
  bc_dict: (g, b, line) => {
    const n = pyInt(g.extra(b).itemCount);
    const pairs: string[] = [];
    for (let i = 0; i < n; i++) pairs.push(`${g.sub(b, `KEY${i}`, TERNARY, line)}: ${g.sub(b, `VALUE${i}`, TERNARY, line)}`);
    return ['{' + pairs.join(', ') + '}', ATOM];
  },
  bc_subscript: (g, b, line) => [`${g.sub(b, 'OBJ', ATOM, line)}[${g.sub(b, 'INDEX', TUPLE, line)}]`, ATOM],
  bc_slice: (g, b, line) => {
    const lo = g.opt(b, 'LOWER', TERNARY, line) || '';
    const hi = g.opt(b, 'UPPER', TERNARY, line) || '';
    const st = g.opt(b, 'STEP', TERNARY, line);
    let code = `${lo}:${hi}`;
    if (st !== null) code += ':' + st;
    else if (truthy(g.extra(b).step)) code += ':';
    return [code, ATOM];
  },
  bc_attribute: (g, b, line) => {
    let obj = g.sub(b, 'OBJ', ATOM, line);
    if (/^\d+$/.test(obj.replace(/^-+/, ''))) obj = `(${obj})`;
    return [`${obj}.${g.fstr(b, 'ATTR', '_')}`, ATOM];
  },
  bc_call: (g, b, line) => {
    const es = g.extra(b);
    const mode = 'mode' in es ? es.mode : 'name';
    let func: string;
    if (mode === 'method') func = `${g.sub(b, 'OBJ', ATOM, line)}.${g.fstr(b, 'NAME', '_')}`;
    else if (mode === 'expr') func = g.sub(b, 'FUNC', ATOM, line);
    else func = g.fstr(b, 'NAME', '_') || '_';
    const kws = (Array.isArray(es.keywords) ? es.keywords : []).map((k) => pyStr(k));
    return [`${func}(${g.args(b, line, pyInt(es.args), kws)})`, ATOM];
  },
  procedures_callreturn: (g, b, line) => g.callReturn(b, line),
  bc_input: (g, b, line) => {
    const prompt = g.opt(b, 'PROMPT', TERNARY, line);
    return [`input(${prompt || ''})`, ATOM];
  },
  bc_ai_prompt: (g, b, line) => {
    g.requires.add('httpx');
    g.requires.add('os');
    const base = pyStrLiteral(g.fstr(b, 'BASE_URL', 'http://127.0.0.1:11434/v1'));
    const model = pyStrLiteral(g.fstr(b, 'MODEL', ''));
    const prompt = g.sub(b, 'PROMPT', TERNARY, line, '""');
    return [
      `httpx.post(${base} + "/chat/completions", json={"model": ${model}, "messages": ` +
        `[{"role": "user", "content": ${prompt}}]}, headers={"Authorization": "Bearer " + ` +
        `os.environ.get("BLOCKCODE_AI_KEY", "")}, timeout=60).json()` +
        `["choices"][0]["message"]["content"]`,
      ATOM,
    ];
  },
  bc_api_request: (g, b, line) => {
    g.requires.add('httpx');
    const method = pyStrLiteral(g.fstr(b, 'METHOD', 'GET'));
    const url = g.sub(b, 'URL', TERNARY, line, '""');
    const body = g.opt(b, 'BODY', TERNARY, line);
    const payload = body !== null ? `, json=${body}` : '';
    return [`httpx.request(${method}, ${url}${payload}, timeout=30).json()`, ATOM];
  },
};

/* ------------------------------------------------- таблица инструкций */

type StmtFn = (g: Gen, b: BlockJson, level: number, kind: string) => void;

const STMTS: Record<string, StmtFn> = {
  variables_set: (g, b, level) => g.simple(level, (ln) => `${g.varName(b)} = ${g.sub(b, 'VALUE', TUPLE, ln)}`),
  bc_assign: (g, b, level) =>
    g.simple(level, (ln) => `${g.sub(b, 'TARGET', TUPLE, ln, '_')} = ${g.sub(b, 'VALUE', TUPLE, ln)}`),
  bc_augassign: (g, b, level) => {
    const op = AUG_OPS[g.fstr(b, 'OP', 'ADD')] ?? '+=';
    g.simple(level, (ln) => `${g.sub(b, 'TARGET', ATOM, ln, '_')} ${op} ${g.sub(b, 'VALUE', TUPLE, ln, '0')}`);
  },
  bc_annassign: (g, b, level) =>
    g.simple(level, (ln) => {
      const code = `${g.sub(b, 'TARGET', ATOM, ln, '_')}: ${g.fstr(b, 'ANNOTATION', 'object')}`;
      const value = g.opt(b, 'VALUE', TUPLE, ln);
      return code + (value !== null ? ` = ${value}` : '');
    }),
  math_change: (g, b, level) => g.simple(level, (ln) => `${g.varName(b)} += ${g.sub(b, 'DELTA', TUPLE, ln, '1')}`),
  text_print: (g, b, level) => g.simple(level, (ln) => `print(${g.sub(b, 'TEXT', TERNARY, ln, pyStrLiteral(''))})`),
  bc_expr_statement: (g, b, level) => g.simple(level, (ln) => g.sub(b, 'VALUE', TUPLE, ln)),
  bc_pass: (g, _b, level) => void g.emit('pass', level),
  bc_return: (g, b, level) =>
    g.simple(level, (ln) => {
      const v = g.opt(b, 'VALUE', TUPLE, ln);
      return 'return' + (v !== null ? ` ${v}` : '');
    }),
  controls_flow_statements: (g, b, level) => void g.emit(g.field(b, 'FLOW') === 'CONTINUE' ? 'continue' : 'break', level),
  controls_if: (g, b, level) => {
    const es = g.extra(b);
    const n = pyInt(es.elseIfCount);
    for (let i = 0; i <= n; i++) {
      const ln = g.nextLine();
      g.emit(`${i === 0 ? 'if' : 'elif'} ${g.sub(b, `IF${i}`, TERNARY, ln, 'False')}:`, level);
      g.body(g.child(b, `DO${i}`), level + 1);
    }
    if (truthy(es.hasElse) || g.child(b, 'ELSE') !== null) {
      g.emit('else:', level);
      g.body(g.child(b, 'ELSE'), level + 1);
    }
  },
  controls_whileUntil: (g, b, level) => {
    const ln = g.nextLine();
    if (g.field(b, 'MODE') === 'UNTIL') g.emit(`while not ${g.sub(b, 'BOOL', NOT, ln, 'False')}:`, level);
    else g.emit(`while ${g.sub(b, 'BOOL', TERNARY, ln, 'False')}:`, level);
    g.body(g.child(b, 'DO'), level + 1);
  },
  controls_for: (g, b, level) => {
    const ln = g.nextLine();
    const args = [g.sub(b, 'FROM', TERNARY, ln, '0'), g.sub(b, 'TO', TERNARY, ln, '0')];
    const by = g.opt(b, 'BY', TERNARY, ln);
    if (by !== null) args.push(by);
    g.emit(`for ${g.varName(b)} in range(${args.join(', ')}):`, level);
    g.body(g.child(b, 'DO'), level + 1);
  },
  controls_forEach: (g, b, level) => {
    const ln = g.nextLine();
    g.emit(`for ${g.varName(b)} in ${g.sub(b, 'LIST', TUPLE, ln, '[]')}:`, level);
    g.body(g.child(b, 'DO'), level + 1);
  },
  bc_for: (g, b, level) => {
    const ln = g.nextLine();
    g.emit(`for ${g.sub(b, 'TARGET', TUPLE, ln, '_')} in ${g.sub(b, 'ITER', TUPLE, ln, '[]')}:`, level);
    g.body(g.child(b, 'DO'), level + 1);
  },
  procedures_defnoreturn: (g, b, level) => g.procedure(b, level),
  procedures_defreturn: (g, b, level) => g.procedure(b, level),
  procedures_callnoreturn: (g, b, level) => g.simple(level, (ln) => g.callReturn(b, ln)[0]),
  bc_function: (g, b, level) => g.functionDef(b, level),
  bc_method: (g, b, level) => g.functionDef(b, level),
  bc_class: (g, b, level) => {
    g.decorators(b, level);
    const ln = g.nextLine();
    const n = pyInt(g.extra(b).bases);
    const bases: string[] = [];
    for (let i = 0; i < n; i++) bases.push(g.sub(b, `BASE${i}`, TERNARY, ln, 'object'));
    g.emit(`class ${g.fstr(b, 'NAME', 'C')}` + (bases.length ? `(${bases.join(', ')})` : '') + ':', level);
    g.body(g.child(b, 'BODY'), level + 1, 'class');
  },
  bc_try_except: (g, b, level) => {
    const es = g.extra(b);
    g.emit('try:', level);
    g.body(g.child(b, 'BODY'), level + 1);
    const handlers = pyInt(es.handlers);
    for (let i = 0; i < handlers; i++) {
      const ln = g.nextLine();
      const typ = g.opt(b, `TYPE${i}`, TERNARY, ln);
      const rawName = g.field(b, `NAME${i}`, '');
      const name = pyStrip(truthy(rawName) ? pyStr(rawName) : '');
      const head = 'except' + (typ !== null ? ` ${typ}` : '') + (name && typ !== null ? ` as ${name}` : '');
      g.emit(head + ':', level);
      g.body(g.child(b, `HANDLER${i}`), level + 1);
    }
    if (truthy(es.hasElse)) {
      g.emit('else:', level);
      g.body(g.child(b, 'ELSE'), level + 1);
    }
    if (truthy(es.hasFinally) || !truthy(es.handlers)) {
      g.emit('finally:', level);
      g.body(g.child(b, 'FINALLY'), level + 1);
    }
  },
  bc_raise: (g, b, level) =>
    g.simple(level, (ln) => {
      const exc = g.opt(b, 'EXC', TERNARY, ln);
      const cause = g.opt(b, 'CAUSE', TERNARY, ln);
      return 'raise' + (exc !== null ? ` ${exc}` : '') + (cause !== null && exc !== null ? ` from ${cause}` : '');
    }),
  bc_assert: (g, b, level) =>
    g.simple(level, (ln) => {
      const msg = g.opt(b, 'MSG', TERNARY, ln);
      return `assert ${g.sub(b, 'TEST', TERNARY, ln, 'True')}` + (msg !== null ? `, ${msg}` : '');
    }),
  bc_import: (g, b, level) => void g.emit(`import ${g.fstr(b, 'NAMES', '')}`, level),
  bc_from_import: (g, b, level) => void g.emit(`from ${g.fstr(b, 'MODULE', '.')} import ${g.fstr(b, 'NAMES', '*')}`, level),
  bc_comment: (g, b, level) => {
    for (const ln of g.fstr(b, 'TEXT', '').split('\n')) g.emit(commentLine(ln), level);
  },
  bc_docstring: (g, b, level) => void g.emit(docstringLiteral(g.fstr(b, 'TEXT', '')), level),
  bc_raw_python: (g, b, level) => {
    const raw = g.extra(b).verbatim_lines;
    const verbatim = new Set((Array.isArray(raw) ? raw : []).map((i) => Math.trunc(Number(i))));
    const code = g.field(b, 'CODE', '');
    g.rawLines(truthy(code) ? pyStr(code) : 'pass', level, verbatim);
  },
};

/** Python-код рабочего пространства Blockly + карта строк (block_id ↔ строки). */
export function blocksToPython(workspace: WorkspaceJson | null | undefined): GenResult {
  if (!workspace || !truthy(workspace)) return { code: '', source_map: [], warnings: [], requires: [] };
  return new Gen(workspace).generate();
}
