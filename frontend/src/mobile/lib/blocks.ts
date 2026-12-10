/**
 * Модель BlockListEditor (Mob-6): рабочее пространство Blockly (JSON из /blocks/from-python)
 * превращается в дерево инструкций — вертикальный список с отступами. Операции чистые
 * (иммутабельные): перемещение, вставка, удаление, правка поля и слота; обратное
 * преобразование собирает цепочки `next` и координаты верхних блоков (порядок генерации).
 */

export interface RawBlock {
  type: string;
  id: string;
  fields?: Record<string, unknown>;
  inputs?: Record<string, { block?: RawBlock; shadow?: RawBlock }>;
  next?: { block?: RawBlock };
  extraState?: unknown;
  x?: number;
  y?: number;
  [k: string]: unknown;
}

export interface WorkspaceVariable {
  name: string;
  id: string;
  type?: string;
}

export interface WorkspaceJson {
  blocks?: { languageVersion?: number; blocks?: RawBlock[] };
  variables?: WorkspaceVariable[];
  [k: string]: unknown;
}

export interface VocabInput {
  name: string;
  kind: 'value' | 'statement' | string;
  optional?: boolean;
}

export interface VocabField {
  name: string;
  kind: string;
  options?: [string, string][];
}

export interface VocabBlock {
  type: string;
  category: string;
  shape: 'value' | 'statement' | 'top' | string;
  title: string;
  fields: VocabField[];
  inputs: VocabInput[];
  python: string;
  read_only?: boolean;
  from_python?: boolean;
}

export interface Vocabulary {
  version: string;
  categories: string[];
  blocks: VocabBlock[];
}

/** Узел дерева: блок без цепочки next и без вложенных инструкций + списки инструкций по входам. */
export interface BNode {
  block: RawBlock;
  stmts: { input: string; nodes: BNode[] }[];
}

export interface BlockTree {
  roots: BNode[];
  variables: WorkspaceVariable[];
  /** Прочие поля рабочего пространства (сохраняются как есть). */
  extra: Record<string, unknown>;
}

/** Ссылка на список инструкций: корень (parentId=null) или вход блока. */
export interface ListRef {
  parentId: string | null;
  input: string | null;
}

export type Row =
  | { kind: 'block'; id: string; type: string; depth: number; list: ListRef; index: number; branch: string | null }
  | { kind: 'slot'; depth: number; list: ListRef; index: number; branch: string | null };

export type ShapeOf = (type: string) => string | undefined;

export function vocabShape(vocab: Vocabulary | null | undefined): ShapeOf {
  const map = new Map((vocab?.blocks ?? []).map((b) => [b.type, b.shape]));
  return (type) => map.get(type);
}

/** Имена входов-инструкций блока: объявленные в словаре (без «…») и фактически занятые инструкциями. */
function statementInputs(block: RawBlock, shapeOf: ShapeOf, vocab?: Vocabulary | null): string[] {
  const names: string[] = [];
  const def = vocab?.blocks.find((b) => b.type === block.type);
  const extra = (block.extraState ?? {}) as Record<string, unknown>;
  for (const inp of def?.inputs ?? []) {
    if (inp.kind !== 'statement' || inp.name.includes('…')) continue;
    if (inp.name === 'ELSE' && !block.inputs?.ELSE && !extra.hasElse) continue;
    if (inp.name === 'FINALLY' && !block.inputs?.FINALLY && !extra.hasFinally) continue;
    names.push(inp.name);
  }
  for (const [name, slot] of Object.entries(block.inputs ?? {})) {
    const child = slot.block;
    if (!child || names.includes(name)) continue;
    const shape = shapeOf(child.type);
    if (shape === 'statement' || shape === 'top' || (shape === undefined && child.next !== undefined)) names.push(name);
  }
  return names.sort((a, b) => inputRank(a) - inputRank(b));
}

/** Порядок веток: тело/DO0, DO1…, обработчики, ELSE, FINALLY. */
function inputRank(name: string): number {
  if (name === 'ELSE') return 900;
  if (name === 'FINALLY') return 950;
  const m = /^(DO|HANDLER)(\d+)$/.exec(name);
  if (m) return (m[1] === 'HANDLER' ? 500 : 100) + Number(m[2]);
  return 0;
}

function chain(first: RawBlock | undefined): RawBlock[] {
  const out: RawBlock[] = [];
  let cur = first;
  while (cur) {
    out.push(cur);
    cur = cur.next?.block;
  }
  return out;
}

function toNode(block: RawBlock, shapeOf: ShapeOf, vocab?: Vocabulary | null): BNode {
  const stmtNames = statementInputs(block, shapeOf, vocab);
  const inputs: RawBlock['inputs'] = {};
  for (const [name, slot] of Object.entries(block.inputs ?? {})) if (!stmtNames.includes(name)) inputs[name] = slot;
  const { next: _next, ...rest } = block;
  void _next;
  const clean: RawBlock = { ...rest, inputs: Object.keys(inputs).length ? inputs : undefined };
  if (!clean.inputs) delete clean.inputs;
  return {
    block: clean,
    stmts: stmtNames.map((input) => ({ input, nodes: chain(block.inputs?.[input]?.block).map((b) => toNode(b, shapeOf, vocab)) })),
  };
}

/** JSON рабочего пространства → дерево. Верхние блоки упорядочены как при генерации (по y, затем x). */
export function fromWorkspace(ws: WorkspaceJson | null | undefined, shapeOf: ShapeOf, vocab?: Vocabulary | null): BlockTree {
  const tops = [...(ws?.blocks?.blocks ?? [])];
  const withPos = tops.every((b) => typeof b.x === 'number' && typeof b.y === 'number');
  if (withPos) tops.sort((a, b) => (a.y as number) - (b.y as number) || (a.x as number) - (b.x as number));
  const { blocks: _b, variables, ...extra } = ws ?? {};
  void _b;
  return { roots: tops.map((b) => toNode(b, shapeOf, vocab)), variables: [...(variables ?? [])], extra };
}

function fromNode(node: BNode): RawBlock {
  const inputs: NonNullable<RawBlock['inputs']> = { ...(node.block.inputs ?? {}) };
  for (const s of node.stmts) {
    const blocks = s.nodes.map(fromNode);
    for (let i = 0; i < blocks.length - 1; i++) blocks[i].next = { block: blocks[i + 1] };
    if (blocks.length) inputs[s.input] = { block: blocks[0] };
    else delete inputs[s.input];
  }
  const out: RawBlock = { ...node.block };
  delete out.x;
  delete out.y;
  if (Object.keys(inputs).length) out.inputs = inputs;
  else delete out.inputs;
  return out;
}

/** Шаг по вертикали между верхними блоками при сохранении порядка. */
export const TOP_STEP = 40;

/** Дерево → JSON рабочего пространства Blockly. */
export function toWorkspace(tree: BlockTree): WorkspaceJson {
  const blocks = tree.roots.map((n, i) => ({ ...fromNode(n), x: 20, y: i * TOP_STEP }));
  return { ...tree.extra, blocks: { languageVersion: 0, blocks }, variables: tree.variables };
}

/* ------------------------------------------------------------- навигация */

function listOf(tree: BlockTree, ref: ListRef): BNode[] | null {
  if (ref.parentId === null) return tree.roots;
  const parent = findNodeById(tree, ref.parentId);
  return parent?.stmts.find((s) => s.input === ref.input)?.nodes ?? null;
}

export function findNodeById(tree: BlockTree, id: string): BNode | null {
  const walk = (nodes: BNode[]): BNode | null => {
    for (const n of nodes) {
      if (n.block.id === id) return n;
      for (const s of n.stmts) {
        const f = walk(s.nodes);
        if (f) return f;
      }
    }
    return null;
  };
  return walk(tree.roots);
}

/** Где лежит блок: список и индекс. */
export function locate(tree: BlockTree, id: string): { list: ListRef; index: number } | null {
  const walk = (nodes: BNode[], ref: ListRef): { list: ListRef; index: number } | null => {
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.block.id === id) return { list: ref, index: i };
      for (const s of n.stmts) {
        const f = walk(s.nodes, { parentId: n.block.id, input: s.input });
        if (f) return f;
      }
    }
    return null;
  };
  return walk(tree.roots, { parentId: null, input: null });
}

/** Плоский список строк: блоки с глубиной и слоты «+ блок сюда» в пустых входах-инструкциях. */
export function flatten(tree: BlockTree): Row[] {
  const rows: Row[] = [];
  const walk = (nodes: BNode[], ref: ListRef, depth: number, branch: string | null) => {
    nodes.forEach((n, i) => {
      rows.push({ kind: 'block', id: n.block.id, type: n.block.type, depth, list: ref, index: i, branch: i === 0 ? branch : null });
      n.stmts.forEach((s, si) => {
        const childRef = { parentId: n.block.id, input: s.input };
        const label = si === 0 ? null : s.input;
        if (s.nodes.length === 0) rows.push({ kind: 'slot', depth: depth + 1, list: childRef, index: 0, branch: label });
        else walk(s.nodes, childRef, depth + 1, label);
      });
    });
  };
  walk(tree.roots, { parentId: null, input: null }, 0, null);
  return rows;
}

/* --------------------------------------------------------------- правки */

function clone(tree: BlockTree): BlockTree {
  return structuredClone(tree);
}

function contains(node: BNode, id: string): boolean {
  return node.stmts.some((s) => s.nodes.some((n) => n.block.id === id || contains(n, id)));
}

/**
 * Переместить блок (вместе с вложенными) в список target на позицию index (индекс до удаления
 * из исходного списка). Перемещение внутрь самого себя запрещено — дерево не меняется.
 */
export function moveBlock(tree: BlockTree, id: string, target: { list: ListRef; index: number }): BlockTree {
  const from = locate(tree, id);
  if (!from) return tree;
  const self = findNodeById(tree, id) as BNode;
  if (target.list.parentId === id || (target.list.parentId && contains(self, target.list.parentId))) return tree;
  const next = clone(tree);
  const src = listOf(next, from.list);
  const dst = listOf(next, target.list);
  if (!src || !dst) return tree;
  const [node] = src.splice(from.index, 1);
  let index = target.index;
  if (src === dst && from.index < index) index -= 1;
  dst.splice(Math.max(0, Math.min(index, dst.length)), 0, node);
  return next;
}

/** Сдвинуть блок на одну позицию вверх/вниз среди соседей. */
export function nudgeBlock(tree: BlockTree, id: string, dir: -1 | 1): BlockTree {
  const at = locate(tree, id);
  if (!at) return tree;
  const len = listOf(tree, at.list)?.length ?? 0;
  const to = at.index + dir;
  if (to < 0 || to >= len) return tree;
  return moveBlock(tree, id, { list: at.list, index: dir === 1 ? to + 1 : to });
}

/** Вставить блоки (с их цепочками next) в список на позицию index. */
export function insertBlocks(tree: BlockTree, list: ListRef, index: number, blocks: RawBlock[], shapeOf: ShapeOf, vocab?: Vocabulary | null): BlockTree {
  const next = clone(tree);
  const dst = listOf(next, list);
  if (!dst) return tree;
  const nodes = blocks.flatMap((b) => chain(b)).map((b) => toNode(b, shapeOf, vocab));
  dst.splice(Math.max(0, Math.min(index, dst.length)), 0, ...nodes);
  return next;
}

export function removeBlock(tree: BlockTree, id: string): BlockTree {
  const at = locate(tree, id);
  if (!at) return tree;
  const next = clone(tree);
  listOf(next, at.list)?.splice(at.index, 1);
  return next;
}

/** Задать значение поля блока. */
export function setField(tree: BlockTree, id: string, field: string, value: unknown): BlockTree {
  const next = clone(tree);
  const node = findNodeById(next, id);
  if (!node) return tree;
  node.block.fields = { ...(node.block.fields ?? {}), [field]: value };
  return next;
}

/** Задать блок значения во входе (null — очистить вход). */
export function setValueInput(tree: BlockTree, id: string, input: string, value: RawBlock | null): BlockTree {
  const next = clone(tree);
  const node = findNodeById(next, id);
  if (!node) return tree;
  const inputs = { ...(node.block.inputs ?? {}) };
  if (value) inputs[input] = { block: value };
  else delete inputs[input];
  node.block.inputs = inputs;
  return next;
}

/** Добавить переменные, которых ещё нет (по id). */
export function mergeVariables(tree: BlockTree, vars: WorkspaceVariable[]): BlockTree {
  const have = new Set(tree.variables.map((v) => v.id));
  const add = vars.filter((v) => !have.has(v.id));
  if (!add.length) return tree;
  return { ...tree, variables: [...tree.variables, ...add] };
}

/** Найти или создать переменную по имени (id в стиле импорта: v-<имя>). */
export function ensureVariable(tree: BlockTree, name: string): { tree: BlockTree; id: string } {
  const found = tree.variables.find((v) => v.name === name);
  if (found) return { tree, id: found.id };
  let id = `v-${name}`;
  let n = 1;
  while (tree.variables.some((v) => v.id === id)) id = `v-${name}-${n++}`;
  return { tree: { ...tree, variables: [...tree.variables, { name, id }] }, id };
}

/** Переименовать id всех блоков (уникальные id для вставок из разбора Python). */
export function reId(block: RawBlock, prefix: string): RawBlock {
  const walk = (b: RawBlock): RawBlock => {
    const out: RawBlock = { ...b, id: `${prefix}${b.id}` };
    if (b.inputs) {
      out.inputs = Object.fromEntries(
        Object.entries(b.inputs).map(([k, v]) => [k, { ...v, block: v.block ? walk(v.block) : undefined }]),
      );
    }
    if (b.next?.block) out.next = { block: walk(b.next.block) };
    return out;
  };
  return walk(block);
}

/** Заготовка нового блока по словарю: пустые текстовые поля, первые варианты списков, переменная. */
export function skeletonBlock(def: VocabBlock, id: string, varId?: string): RawBlock {
  const fields: Record<string, unknown> = {};
  for (const f of def.fields) {
    if (f.kind === 'field_dropdown' && f.options?.length) fields[f.name] = f.options[0][1];
    else if (f.kind === 'field_number') fields[f.name] = 0;
    else if (f.kind === 'field_variable') {
      if (varId) fields[f.name] = { id: varId };
    } else if (f.kind === 'field_input' || f.kind === 'field_multilinetext') fields[f.name] = '';
  }
  const b: RawBlock = { type: def.type, id };
  if (Object.keys(fields).length) b.fields = fields;
  if (def.type === 'bc_call') b.extraState = { mode: 'name', args: 0, keywords: [] };
  return b;
}

/** Блоки-инструкции словаря, которые можно вставить на телефоне (без read-only кода). */
export function insertableBlocks(vocab: Vocabulary | null | undefined): VocabBlock[] {
  return (vocab?.blocks ?? []).filter((b) => (b.shape === 'statement' || b.shape === 'top') && !b.read_only && b.type !== 'bc_raw_python');
}

/** Строка исходника для блока по source_map сгенерированного кода. */
export function lineForBlock(code: string, sourceMap: { block_id: string; line: number }[], id: string): string | null {
  const entry = sourceMap.find((e) => e.block_id === id);
  if (!entry) return null;
  return code.split(/\r\n|\n|\r/)[entry.line - 1]?.trim() ?? null;
}
