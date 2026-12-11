/**
 * Узел режима «Код на холсте»: read-only фрейм кода функции (Monaco, грузится лениво).
 * Двойной щелчок по строке открывает Code Studio на этой строке. Если Monaco не загрузился —
 * честный простой текст с номерами строк (тоже только чтение).
 */
import './i18n';
import { Component, createContext, lazy, memo, Suspense, useContext, useMemo, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { NodeProps } from '@xyflow/react';
import { useFileContent } from '../../api/hooks';
import { GraphHandles, NODE_KINDS, NodeShapeGlyph, nodeStateClass, type GraphRfNode } from '../../graph';
import { CANVAS_MAX_LINES } from './model';

const MonacoBody = lazy(() => import('./MonacoBody'));

export interface CodeFrameContextValue {
  pid: string;
  openAt: (entityId: string, file: string, line: number) => void;
}

export const CodeFrameContext = createContext<CodeFrameContextValue | null>(null);

class Boundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function PlainCode({ text, from, onOpenLine }: { text: string; from: number; onOpenLine: (line: number) => void }) {
  return (
    <pre className="bc-codeframe__plain">
      {text.split('\n').map((l, i) => (
        <div key={i} onDoubleClick={(e) => { e.stopPropagation(); onOpenLine(from + i); }}>
          <span className="bc-codeframe__ln">{from + i}</span>
          {l || ' '}
        </div>
      ))}
    </pre>
  );
}

export const CodeFrame = memo(function CodeFrame({ data }: NodeProps<GraphRfNode>) {
  const { t: tr } = useTranslation();
  const ctx = useContext(CodeFrameContext);
  const n = data.node;
  const file = String(n.data?.file ?? '');
  const from = Number(n.data?.line ?? 1);
  const to = Number(n.data?.endLine ?? from);
  const content = useFileContent(ctx?.pid, file);
  const text = useMemo(() => {
    const lines = content.data?.content.split('\n') ?? [];
    return lines.slice(from - 1, Math.min(to, from - 1 + CANVAS_MAX_LINES)).join('\n');
  }, [content.data, from, to]);
  const openLine = (line: number) => ctx?.openAt(n.id, file, line);
  const plain = <PlainCode text={text} from={from} onOpenLine={openLine} />;
  return (
    <div
      className={`bc-codeframe bc-gnode ${nodeStateClass(data)}`}
      style={{ ['--gn' as string]: NODE_KINDS[n.kind].color } as CSSProperties}
      title={tr('arch.canvas.open')}
      data-entity={n.id}
    >
      <GraphHandles direction={data.direction} />
      <div className="bc-gnode__head">
        <NodeShapeGlyph kind={n.kind} />
        <span className="bc-gnode__label">{n.label}</span>
        <span className="bc-faint bc-codeframe__loc">{file}:{from}</span>
      </div>
      <div className="bc-codeframe__body nodrag">
        {content.data ? (
          <Boundary fallback={plain}>
            <Suspense fallback={plain}>
              <MonacoBody text={text} file={file} from={from} onOpenLine={openLine} />
            </Suspense>
          </Boundary>
        ) : (
          <div className="bc-faint bc-codeframe__loading">{content.error ? String((content.error as Error).message) : tr('arch.canvas.loading')}</div>
        )}
      </div>
    </div>
  );
});
