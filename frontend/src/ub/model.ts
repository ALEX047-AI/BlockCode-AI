/**
 * Универсальная модель блоков (Universal Blocks, UB) — единый план переработки, этап 1.
 *
 * Блок не привязан к языку: это одна инструкция исходного кода (функция, цикл, условие, вызов…).
 * Составной блок чередует текст и тела: `if x:` [тело] `else:` [тело] или `function f() {` [тело] `}`.
 * Выражения не разбиваются на вложенные блоки: блок читается как строка кода с подсветкой.
 *
 * Код — источник истины. Блоки строятся из кода (fromCode) и превращаются обратно в код (toCode).
 * Нетронутые блоки выводятся дословно из исходного текста (`raw`), изменённые — по своим частям
 * с отступами языка. Так перегонка код → блоки → код не теряет ни символа там, где ничего не менялось.
 */

/** Вид блока: определяет цвет, значок и поведение палитры; одинаков для всех языков. */
export type BlockKind =
  | 'function' // функция, метод, конструктор, лямбда с телом
  | 'type' // класс, интерфейс, структура, перечисление, пространство имён
  | 'branch' // if / switch / match / case
  | 'loop' // for / while / do
  | 'try' // try / catch / finally / with
  | 'import' // import / include / using / package
  | 'jump' // return / break / continue / throw / raise / yield
  | 'assign' // присваивание, объявление переменной
  | 'call' // выражение-инструкция, вызов
  | 'comment'
  | 'statement' // прочая инструкция
  | 'raw' // не разобрано (ошибка разбора) — текст как есть
  | 'custom'; // свой блок (этап 6)

export interface UBody {
  id: string;
  blocks: UBlock[];
  /** id блоков тела в исходнике: состав не менялся, если совпадает с текущим. */
  origIds?: string[];
  /** Тело записано в одну строку с заголовком (`{}`, `{ x: number; y: number }`): так и выводится. */
  inline?: boolean;
}

export type UPart = string | UBody;

export interface UOrigin {
  /** Исходный текст блока дословно (от начала узла до конца, с хвостовым комментарием строки). */
  raw: string;
  /** Отступ строки, с которой начинается блок (пробелы/табуляции). */
  indent: string;
  /** Пробелы и переводы строк перед блоком в исходнике (от предыдущего соседа). */
  sepBefore: string;
  /** id предыдущего соседа в исходнике (null — первый в теле). */
  prevId: string | null;
  /** Смещения начала и конца блока в исходнике (переводы строк — `\n`). */
  start: number;
  end: number;
}

export interface UBlock {
  id: string;
  kind: BlockKind;
  /** Тип узла tree-sitter (для подсказок и своих правил языка). */
  nodeType: string;
  /** Чередование текста и тел: простой блок — один текст; составной — текст, тело, текст, …, текст. */
  parts: UPart[];
  /** Пустых строк перед блоком (для вывода изменённых мест). */
  gapBefore: number;
  /** Происхождение из исходника; нет — блок создан в редакторе. */
  origin?: UOrigin;
  /** Части блока изменены (текст или состав тел): выводится по частям, а не из `origin.raw`. */
  dirty?: boolean;
  /** В блоке ошибка разбора. */
  error?: boolean;
  /** Свёрнут в редакторе (не влияет на код). */
  collapsed?: boolean;
  /** Свой блок (вид `custom`): шаблон и значения мест подстановки. */
  custom?: CustomUse;
}

/** Данные своего блока в документе (см. custom.ts). */
export interface CustomUse {
  defId: string;
  name: string;
  template: string;
  /** Значения мест подстановки по именам. */
  values: Record<string, string>;
}

export interface UDocument {
  lang: string;
  /** Единица отступа файла (определяется по исходнику). */
  indentUnit: string;
  eol: '\n' | '\r\n';
  /** Корневое тело файла. */
  root: UBody;
  /** Текст после последнего блока (обычно перевод строки). */
  trailing: string;
  /** Исходный текст целиком: для проверки «ничего не изменилось». */
  source: string;
  /** Документ изменён после разбора. */
  dirty?: boolean;
}

let seq = 0;
/** Новый id блока/тела (уникален в пределах сеанса). */
export function newId(prefix = 'b'): string {
  seq += 1;
  return `${prefix}${seq.toString(36)}`;
}

/** Тела блока. */
export function bodiesOf(block: UBlock): UBody[] {
  return block.parts.filter((p): p is UBody => typeof p !== 'string');
}

/** Текстовые части блока (заголовок, связки, хвост). */
export function textsOf(block: UBlock): string[] {
  return block.parts.filter((p): p is string => typeof p === 'string');
}

/** Заголовок блока: первая строка первой текстовой части (для списков, поиска, подписи свёрнутого блока). */
export function headline(block: UBlock): string {
  const first = textsOf(block)[0] ?? '';
  return first.split('\n')[0];
}

/** Обойти все блоки документа (в глубину, в порядке кода). */
export function* walk(body: UBody, depth = 0, parent: UBlock | null = null): Generator<{ block: UBlock; depth: number; parent: UBlock | null; body: UBody }> {
  for (const block of body.blocks) {
    yield { block, depth, parent, body };
    for (const b of bodiesOf(block)) yield* walk(b, depth + 1, block);
  }
}

/** Блок по id. */
export function findBlock(doc: UDocument, id: string): { block: UBlock; body: UBody; index: number; parent: UBlock | null } | null {
  for (const { block, body, parent } of walk(doc.root)) {
    if (block.id === id) return { block, body, index: body.blocks.indexOf(block), parent };
  }
  return null;
}

/** Блок не изменён целиком (ни он, ни потомки): можно вывести дословно. */
export function isClean(block: UBlock): boolean {
  if (block.dirty || !block.origin) return false;
  return bodiesOf(block).every((b) => b.blocks.every(isClean) && bodyUnchanged(b));
}

/** Состав тела совпадает с исходным (порядок соседей тот же). */
export function bodyUnchanged(body: UBody): boolean {
  const orig = body.origIds;
  if (!orig || orig.length !== body.blocks.length) return false;
  return body.blocks.every((b, i) => b.id === orig[i]);
}

/** Номер строки (с 1) для смещения в тексте. */
export function lineAt(source: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset && i < source.length; i++) if (source.charCodeAt(i) === 10) n++;
  return n;
}

/** Строки блока в исходнике документа (с 1, включительно); null — блок создан в редакторе. */
export function blockLines(doc: UDocument, block: UBlock): { line: number; endLine: number } | null {
  if (!block.origin) return null;
  return { line: lineAt(doc.source, block.origin.start), endLine: lineAt(doc.source, Math.max(block.origin.start, block.origin.end - 1)) };
}

/** Самый глубокий блок, содержащий строку (с 1). */
export function blockAtLine(doc: UDocument, line: number): UBlock | null {
  let best: UBlock | null = null;
  for (const { block } of walk(doc.root)) {
    const r = blockLines(doc, block);
    if (r && r.line <= line && line <= r.endLine) best = block;
  }
  return best;
}
