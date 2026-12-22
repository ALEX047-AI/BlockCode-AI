/**
 * Палитра блоков: заготовки инструкций для каждого языка. Заготовка — обычный код (блок появляется из
 * кода, как и всё остальное), `$0` отмечает место, которое выделяется для правки после вставки.
 */
import type { BlockKind } from './model';

export interface Snippet {
  id: string;
  kind: BlockKind;
  /** Ключ подписи в i18n (`bcUb:snip.<id>`). */
  label: string;
  code: string;
  /** Текст на месте `$0` (чтобы код оставался правильным); выделяется для правки. */
  placeholder: string;
}

type Table = Partial<Record<string, string>>;

/** Заготовки по id: python / javascript / typescript / cpp / c / java / csharp / go / rust. */
const T: Record<string, { kind: BlockKind; code: Table; ph?: Table & { all?: string } }> = {
  print: { kind: 'call', code: {
    python: 'print($0)', javascript: 'console.log($0);', typescript: 'console.log($0);', cpp: 'std::cout << $0 << std::endl;',
    c: 'printf("%d\\n", $0);', java: 'System.out.println($0);', csharp: 'Console.WriteLine($0);', go: 'fmt.Println($0)', rust: 'println!("{}", $0);',
  }, ph: { all: 'x', python: '"Привет"' } },
  assign: { kind: 'assign', code: {
    python: 'x = $0', javascript: 'let x = $0;', typescript: 'let x = $0;', cpp: 'auto x = $0;', c: 'int x = $0;',
    java: 'var x = $0;', csharp: 'var x = $0;', go: 'x := $0', rust: 'let mut x = $0;',
  }, ph: { all: '0' } },
  if: { kind: 'branch', code: {
    python: 'if $0:\n    pass', javascript: 'if ($0) {\n}', typescript: 'if ($0) {\n}', cpp: 'if ($0) {\n}', c: 'if ($0) {\n}',
    java: 'if ($0) {\n}', csharp: 'if ($0)\n{\n}', go: 'if $0 {\n}', rust: 'if $0 {\n}',
  }, ph: { all: 'x > 0' } },
  ifElse: { kind: 'branch', code: {
    python: 'if $0:\n    pass\nelse:\n    pass', javascript: 'if ($0) {\n} else {\n}', typescript: 'if ($0) {\n} else {\n}',
    cpp: 'if ($0) {\n} else {\n}', c: 'if ($0) {\n} else {\n}', java: 'if ($0) {\n} else {\n}', csharp: 'if ($0)\n{\n}\nelse\n{\n}',
    go: 'if $0 {\n} else {\n}', rust: 'if $0 {\n} else {\n}',
  }, ph: { all: 'x > 0' } },
  for: { kind: 'loop', code: {
    python: 'for i in range($0):\n    pass', javascript: 'for (let i = 0; i < $0; i++) {\n}', typescript: 'for (let i = 0; i < $0; i++) {\n}',
    cpp: 'for (int i = 0; i < $0; i++) {\n}', c: 'for (int i = 0; i < $0; i++) {\n}', java: 'for (int i = 0; i < $0; i++) {\n}',
    csharp: 'for (int i = 0; i < $0; i++)\n{\n}', go: 'for i := 0; i < $0; i++ {\n}', rust: 'for i in 0..$0 {\n}',
  }, ph: { all: '10' } },
  forEach: { kind: 'loop', code: {
    python: 'for item in $0:\n    pass', javascript: 'for (const item of $0) {\n}', typescript: 'for (const item of $0) {\n}',
    cpp: 'for (auto& item : $0) {\n}', java: 'for (var item : $0) {\n}', csharp: 'foreach (var item in $0)\n{\n}',
    go: 'for _, item := range $0 {\n}', rust: 'for item in $0.iter() {\n}',
  }, ph: { all: 'items' } },
  while: { kind: 'loop', code: {
    python: 'while $0:\n    pass', javascript: 'while ($0) {\n}', typescript: 'while ($0) {\n}', cpp: 'while ($0) {\n}', c: 'while ($0) {\n}',
    java: 'while ($0) {\n}', csharp: 'while ($0)\n{\n}', go: 'for $0 {\n}', rust: 'while $0 {\n}',
  }, ph: { all: 'x > 0' } },
  function: { kind: 'function', code: {
    python: 'def $0():\n    pass', javascript: 'function $0() {\n}', typescript: 'function $0(): void {\n}', cpp: 'void $0() {\n}',
    c: 'void $0(void) {\n}', java: 'static void $0() {\n}', csharp: 'static void $0()\n{\n}', go: 'func $0() {\n}', rust: 'fn $0() {\n}',
  }, ph: { all: 'run' } },
  return: { kind: 'jump', code: {
    python: 'return $0', javascript: 'return $0;', typescript: 'return $0;', cpp: 'return $0;', c: 'return $0;', java: 'return $0;',
    csharp: 'return $0;', go: 'return $0', rust: 'return $0;',
  }, ph: { all: '0', python: 'None' } },
  class: { kind: 'type', code: {
    python: 'class $0:\n    pass', javascript: 'class $0 {\n}', typescript: 'class $0 {\n}', cpp: 'class $0 {\n};', java: 'class $0 {\n}',
    csharp: 'class $0\n{\n}', go: 'type $0 struct {\n}', rust: 'struct $0 {\n}',
  }, ph: { all: 'Item' } },
  try: { kind: 'try', code: {
    python: 'try:\n    pass\nexcept Exception as e:\n    print(e)', javascript: 'try {\n} catch (e) {\n  console.error(e);\n}',
    typescript: 'try {\n} catch (e) {\n  console.error(e);\n}', cpp: 'try {\n} catch (const std::exception& e) {\n}',
    java: 'try {\n} catch (Exception e) {\n}', csharp: 'try\n{\n}\ncatch (Exception e)\n{\n}',
  } },
  import: { kind: 'import', code: {
    python: 'import $0', javascript: "import $0 from '';", typescript: "import $0 from '';", cpp: '#include <$0>', c: '#include <$0>',
    java: 'import $0;', csharp: 'using $0;', go: 'import "$0"', rust: 'use $0;',
  }, ph: { all: 'math', javascript: 'x', typescript: 'x', cpp: 'vector', c: 'stdio.h', java: 'java.util.List', csharp: 'System.Text', go: 'fmt', rust: 'std::io' } },
  comment: { kind: 'comment', code: {
    python: '# $0', javascript: '// $0', typescript: '// $0', cpp: '// $0', c: '// $0', java: '// $0', csharp: '// $0', go: '// $0', rust: '// $0',
  } },
};

/** Заготовки языка (только те, что у языка есть). */
export function snippetsFor(lang: string): Snippet[] {
  const key = lang === 'tsx' ? 'typescript' : lang;
  const out: Snippet[] = [];
  for (const [id, s] of Object.entries(T)) {
    const code = s.code[key];
    if (code) out.push({ id, kind: s.kind, label: `bcUb:snip.${id}`, code, placeholder: s.ph?.[key] ?? s.ph?.all ?? '' });
  }
  return out;
}

/** Код заготовки с отступом файла; выделение — подставленный текст на месте `$0`. */
export function expandSnippet(sn: Pick<Snippet, 'code' | 'placeholder'>, indentUnit: string): { text: string; start: number; end: number } {
  const text = sn.code.replace(/^( {4}| {2})/gm, indentUnit);
  const at = text.indexOf('$0');
  if (at < 0) return { text, start: text.length, end: text.length };
  return { text: text.replace('$0', sn.placeholder), start: at, end: at + sn.placeholder.length };
}
