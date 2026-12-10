/** Узел графа (mod □, cls ◇, fn ○, dat ▬, ui ▢, ag ⌂, ext) и рамка группы PackageFrame. */
import { createContext, memo, useContext, type CSSProperties } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { NODE_KINDS } from './styles';
import type { GGroup, GNode, LayoutDirection } from './types';

export interface GraphCallbacks {
  onToggleGroup?: (groupId: string) => void;
  onLensItem?: (nodeId: string, itemId: string) => void;
  /** Подписи кнопок (локализуются студией). */
  labels?: { collapse?: string; expand?: string };
}

export const GraphCallbacksContext = createContext<GraphCallbacks>({});

export interface GraphNodeData extends Record<string, unknown> {
  node: GNode;
  direction: LayoutDirection;
  selected?: boolean;
  dim?: boolean;
  match?: boolean;
  flash?: boolean;
}

export type GraphRfNode = Node<GraphNodeData, string>;

function cls(...p: (string | false | null | undefined)[]): string {
  return p.filter(Boolean).join(' ');
}

export function NodeShapeGlyph({ kind, size = 10 }: { kind: GNode['kind']; size?: number }) {
  const meta = NODE_KINDS[kind];
  return (
    <span
      className={`bc-gshape bc-gshape--${meta.shape}`}
      style={{ ['--gn' as string]: meta.color, ['--gs' as string]: `${size}px` } as CSSProperties}
      aria-hidden
    />
  );
}

export function GraphHandles({ direction }: { direction: LayoutDirection }) {
  return (
    <>
      <Handle type="target" position={direction === 'RIGHT' ? Position.Left : Position.Top} className="bc-gnode__handle" isConnectable={false} />
      <Handle type="source" position={direction === 'RIGHT' ? Position.Right : Position.Bottom} className="bc-gnode__handle" isConnectable={false} />
    </>
  );
}

/** Классы состояния узла — общие для кастомных узлов студий. */
export function nodeStateClass(d: GraphNodeData): string {
  return cls(d.selected && 'is-selected', d.dim && 'is-dim', d.match && 'is-match', d.node.ai && 'is-ai', d.node.error && 'is-error', d.flash && 'bc-reveal-flash');
}

export const GraphNodeView = memo(function GraphNodeView({ data }: NodeProps<GraphRfNode>) {
  const cb = useContext(GraphCallbacksContext);
  const n = data.node;
  const meta = NODE_KINDS[n.kind];
  const collapsedGroup = typeof n.data?.collapsedGroup === 'string' ? n.data.collapsedGroup : null;
  return (
    <div
      className={cls('bc-gnode', `bc-gnode--${n.kind}`, collapsedGroup && 'bc-gnode--group', nodeStateClass(data))}
      style={{ ['--gn' as string]: meta.color } as CSSProperties}
      data-entity={n.id}
      aria-label={n.label}
    >
      <GraphHandles direction={data.direction} />
      <div className="bc-gnode__head">
        <NodeShapeGlyph kind={n.kind} />
        <span className="bc-gnode__label">{n.label}</span>
        {n.ai && <span className="bc-gnode__ai">AI</span>}
        {n.badge && <span className="bc-gnode__badge">{n.badge}</span>}
        {collapsedGroup && cb.onToggleGroup && (
          <button
            type="button"
            className="bc-gnode__toggle nodrag"
            aria-label={cb.labels?.expand ?? '+'}
            title={cb.labels?.expand}
            onClick={(e) => {
              e.stopPropagation();
              cb.onToggleGroup?.(collapsedGroup);
            }}
          >
            +
          </button>
        )}
      </div>
      {n.sublabel && <div className="bc-gnode__sub">{n.sublabel}</div>}
      {n.lens && n.lens.length > 0 && (
        <ul className="bc-gnode__lens nodrag">
          {n.lens.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  cb.onLensItem?.(n.id, it.id);
                }}
              >
                <NodeShapeGlyph kind={it.kind} size={8} />
                <span className="bc-ellipsis">{it.label}</span>
                {it.badge && <span className="bc-gnode__badge">{it.badge}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});

export interface PackageFrameData extends Record<string, unknown> {
  group: GGroup;
  dim?: boolean;
}

export type PackageFrameRfNode = Node<PackageFrameData, 'bcgroup'>;

/** Рамка группы (пакет/файл). Кнопка «−» сворачивает группу в один узел. */
export const PackageFrame = memo(function PackageFrame({ data }: NodeProps<PackageFrameRfNode>) {
  const cb = useContext(GraphCallbacksContext);
  const g = data.group;
  return (
    <div className={cls('bc-gframe', data.dim && 'is-dim')} data-group={g.id}>
      <div className="bc-gframe__head">
        <span className="bc-gframe__icon" aria-hidden>▣</span>
        <span className="bc-ellipsis">{g.label}</span>
        {g.sublabel && <span className="bc-faint">· {g.sublabel}</span>}
        {cb.onToggleGroup && (
          <button
            type="button"
            className="bc-gnode__toggle nodrag"
            aria-label={cb.labels?.collapse ?? '−'}
            title={cb.labels?.collapse}
            onClick={(e) => {
              e.stopPropagation();
              cb.onToggleGroup?.(g.id);
            }}
          >
            −
          </button>
        )}
      </div>
    </div>
  );
});
