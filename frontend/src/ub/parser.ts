/**
 * Загрузка tree-sitter (WebAssembly) и грамматик языков. Грамматики грузятся лениво — только для
 * открытых файлов. В браузере файлы лежат в `public/ts/` (копирует scripts/copy-ts-wasm.mjs),
 * в тестах (Node) путь задаёт setWasmLocator.
 */
import { Language, Parser } from 'web-tree-sitter';
import type { LangSpec } from './languages';

/** Путь или URL файла .wasm по имени (`tree-sitter.wasm`, `tree-sitter-python.wasm`). */
export type WasmLocator = (file: string) => string;

let locator: WasmLocator = (file) => `${import.meta.env?.BASE_URL ?? '/'}ts/${file}`;
let ready: Promise<void> | null = null;
const languages = new Map<string, Promise<Language>>();

export function setWasmLocator(fn: WasmLocator): void {
  locator = fn;
}

function init(): Promise<void> {
  if (!ready) {
    ready = Parser.init({ locateFile: () => locator('tree-sitter.wasm') }).catch((e: unknown) => {
      ready = null;
      throw e;
    });
  }
  return ready;
}

/** Грамматика языка (загружается один раз). */
export async function loadLanguage(spec: LangSpec): Promise<Language> {
  await init();
  let lang = languages.get(spec.grammar);
  if (!lang) {
    lang = Language.load(locator(`tree-sitter-${spec.grammar}.wasm`));
    languages.set(spec.grammar, lang);
    lang.catch(() => languages.delete(spec.grammar));
  }
  return lang;
}

/** Парсер, настроенный на язык. */
export async function parserFor(spec: LangSpec): Promise<Parser> {
  const language = await loadLanguage(spec);
  const parser = new Parser();
  parser.setLanguage(language);
  return parser;
}
