/** Определение языка Monaco по пути файла — чистая функция без зависимости от monaco-editor (тестируется в vitest). */

/** Язык Monaco по имени/расширению файла (Python, веб, C/C++, Java, C#, Go, Rust, конфиги). */
export function languageOf(path: string): string {
  const name = path.split('/').pop()?.toLowerCase() ?? '';
  const special: Record<string, string> = {
    dockerfile: 'dockerfile', makefile: 'plaintext', '.gitignore': 'plaintext', '.env': 'ini',
    '.editorconfig': 'ini', 'requirements.txt': 'plaintext', 'pipfile': 'ini',
  };
  if (special[name]) return special[name];
  if (name.startsWith('.env.')) return 'ini';
  const ext = name.includes('.') ? (name.split('.').pop() ?? '') : '';
  const map: Record<string, string> = {
    py: 'python', pyi: 'python', pyw: 'python',
    html: 'html', htm: 'html', css: 'css', scss: 'scss', less: 'less',
    js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
    c: 'c', h: 'cpp', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', hxx: 'cpp',
    java: 'java', cs: 'csharp', go: 'go', rs: 'rust', kt: 'kotlin', php: 'php', lua: 'lua', swift: 'swift',
    json: 'json', jsonc: 'json', md: 'markdown', markdown: 'markdown',
    toml: 'ini', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'ini',
    yaml: 'yaml', yml: 'yaml', xml: 'xml', svg: 'xml', sql: 'sql', sh: 'shell', bash: 'shell', txt: 'plaintext',
  };
  return map[ext] ?? 'plaintext';
}
