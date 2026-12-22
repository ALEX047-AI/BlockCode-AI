/**
 * Языки универсальных блоков: какие узлы tree-sitter — тела (содержат инструкции), какие — ветки
 * switch/case с телом после двоеточия, отступ по умолчанию, пустое тело. Вид блока определяется по
 * типу узла общими правилами (classifyNode), поэтому новый язык — это несколько строк описания.
 */
import type { BlockKind } from './model';

export interface LangSpec {
  id: string;
  /** Подпись в интерфейсе. */
  label: string;
  /** Расширения файлов (с точкой). */
  exts: string[];
  /** Имя грамматики в tree-sitter-wasms (`tree-sitter-<grammar>.wasm`). */
  grammar: string;
  /** Узлы-тела: их дочерние узлы — отдельные блоки. */
  bodyTypes: string[];
  /** Ветки switch/case: тело — инструкции после метки. */
  caseTypes: string[];
  /** Отступ по умолчанию, если в файле не найден. */
  indentUnit: string;
  /** Инструкция для пустого тела (Python: pass); null — тело может быть пустым. */
  emptyBody: string | null;
  /** Однострочный комментарий. */
  lineComment: string;
  /** Обёртки: вид определяется по первому значимому вложенному узлу. */
  wrappers: string[];
  /** Инструкции, у которых тело — прямо между `{` и `}` без узла-тела (switch в Go). */
  braceBodies?: string[];
  /** Метки case пишутся на уровне switch (gofmt). */
  flatCases?: boolean;
  /** Инструкции, которые пишутся на уровень левее тела (`public:` в классах C++). */
  outdentTypes?: string[];
}

const C_LIKE_WRAPPERS = ['expression_statement', 'export_statement', 'template_declaration', 'labeled_statement'];

export const LANGUAGES: LangSpec[] = [
  {
    id: 'python', label: 'Python', exts: ['.py', '.pyw'], grammar: 'python',
    bodyTypes: ['block'], caseTypes: [], indentUnit: '    ', emptyBody: 'pass', lineComment: '#',
    wrappers: ['expression_statement', 'decorated_definition'],
  },
  {
    id: 'javascript', label: 'JavaScript', exts: ['.js', '.mjs', '.cjs', '.jsx'], grammar: 'javascript',
    bodyTypes: ['statement_block', 'class_body', 'switch_body'], caseTypes: ['switch_case', 'switch_default'],
    indentUnit: '  ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'typescript', label: 'TypeScript', exts: ['.ts', '.mts', '.cts'], grammar: 'typescript',
    bodyTypes: ['statement_block', 'class_body', 'switch_body', 'interface_body', 'object_type', 'enum_body'],
    caseTypes: ['switch_case', 'switch_default'], indentUnit: '  ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'tsx', label: 'TSX', exts: ['.tsx'], grammar: 'tsx',
    bodyTypes: ['statement_block', 'class_body', 'switch_body', 'interface_body', 'object_type', 'enum_body'],
    caseTypes: ['switch_case', 'switch_default'], indentUnit: '  ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'cpp', label: 'C++', exts: ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx', '.h'], grammar: 'cpp',
    bodyTypes: ['compound_statement', 'field_declaration_list', 'declaration_list'], caseTypes: ['case_statement'],
    indentUnit: '    ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS, outdentTypes: ['access_specifier'],
  },
  {
    id: 'c', label: 'C', exts: ['.c'], grammar: 'c',
    bodyTypes: ['compound_statement', 'field_declaration_list'], caseTypes: ['case_statement'],
    indentUnit: '    ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'java', label: 'Java', exts: ['.java'], grammar: 'java',
    bodyTypes: ['block', 'class_body', 'interface_body', 'constructor_body', 'switch_block', 'enum_body'],
    caseTypes: ['switch_block_statement_group'], indentUnit: '    ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'csharp', label: 'C#', exts: ['.cs'], grammar: 'c_sharp',
    bodyTypes: ['block', 'declaration_list', 'switch_body'], caseTypes: ['switch_section'],
    indentUnit: '    ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
  {
    id: 'go', label: 'Go', exts: ['.go'], grammar: 'go',
    bodyTypes: ['block', 'field_declaration_list'], caseTypes: ['expression_case', 'default_case', 'type_case', 'communication_case'],
    indentUnit: '\t', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
    braceBodies: ['expression_switch_statement', 'type_switch_statement', 'select_statement', 'interface_type'], flatCases: true,
  },
  {
    id: 'rust', label: 'Rust', exts: ['.rs'], grammar: 'rust',
    bodyTypes: ['block', 'declaration_list', 'field_declaration_list'], caseTypes: [],
    indentUnit: '    ', emptyBody: null, lineComment: '//', wrappers: C_LIKE_WRAPPERS,
  },
];

export function langById(id: string): LangSpec | undefined {
  return LANGUAGES.find((l) => l.id === id);
}

/** Язык по имени файла (расширение); null — не поддерживается. */
export function langForPath(path: string): LangSpec | null {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = lower.slice(dot);
  return LANGUAGES.find((l) => l.exts.includes(ext)) ?? null;
}

/** Правила вида блока по типу узла tree-sitter (общие для всех языков; порядок важен). */
const KIND_RULES: [RegExp, BlockKind][] = [
  [/comment/, 'comment'],
  [/^ERROR$/, 'raw'],
  [/import|include|using_directive|package_clause|package_declaration|use_declaration|extern_crate|^preproc_/, 'import'],
  [/class|interface|struct|enum|trait|impl_item|namespace|^module$|mod_item|type_declaration|type_alias|object_declaration|record/, 'type'],
  [/function|method|constructor|lambda|arrow|func_literal|closure/, 'function'],
  [/^if|_if$|if_statement|if_expression|switch|match|case|when|conditional|elif|else/, 'branch'],
  [/^for|for_|while|do_statement|loop/, 'loop'],
  [/try|catch|except|finally|with_statement|using_statement|defer|lock_statement/, 'try'],
  [/return|break|continue|throw|raise|yield|goto|pass_statement/, 'jump'],
  [/assign|declaration|variable|lexical|let_|const_|short_var|field|property|global|nonlocal/, 'assign'],
  [/expression_statement|call|print/, 'call'],
];

export function kindOfType(type: string): BlockKind {
  for (const [re, kind] of KIND_RULES) if (re.test(type)) return kind;
  return 'statement';
}
