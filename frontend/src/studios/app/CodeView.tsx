/** Read-only Monaco для сгенерированных файлов и OpenAPI (грузится лениво). */
import Editor from '@monaco-editor/react';
import { ensureMonaco, languageOf } from '../../editor/monaco';
import { useUiStore } from '../../state/ui';

ensureMonaco();

export default function CodeView({ path, value, language }: { path: string; value: string; language?: string }) {
  const editor = useUiStore((s) => s.editor);
  return (
    <Editor
      path={`bc-app-preview://${path}`}
      value={value}
      language={language && language !== 'text' ? language : languageOf(path)}
      theme="bc"
      options={{
        readOnly: true,
        domReadOnly: true,
        minimap: { enabled: false },
        fontSize: editor?.font_size ?? 13,
        wordWrap: 'on',
        scrollBeyondLastLine: false,
        renderLineHighlight: 'none',
        automaticLayout: true,
      }}
    />
  );
}
