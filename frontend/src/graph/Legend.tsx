/** Легенда стилей рёбер и видов узлов (подписи — от студии, i18n). */
import { EDGE_STYLES, NODE_KINDS } from './styles';
import type { EdgeVariant, GraphNodeKind } from './types';
import { NodeShapeGlyph } from './GraphNode';

export interface LegendProps {
  edges: { variant: EdgeVariant; label: string; count?: number }[];
  nodes?: { kind: GraphNodeKind; label: string }[];
  title?: string;
  extra?: { label: string; swatch: 'cycle' }[];
}

export function EdgeSwatch({ variant, cycle }: { variant: EdgeVariant; cycle?: boolean }) {
  const st = cycle ? { ...EDGE_STYLES[variant], stroke: 'var(--err)' } : EDGE_STYLES[variant];
  if (variant === 'bundle') return <span className="bc-glegend__bundle">×N</span>;
  return (
    <svg width="28" height="8" aria-hidden className="bc-glegend__swatch">
      <line x1="1" y1="4" x2="27" y2="4" stroke={st.stroke} strokeWidth={st.width} strokeDasharray={st.dash} strokeLinecap={st.linecap ?? 'butt'} />
    </svg>
  );
}

export function Legend({ edges, nodes, title, extra }: LegendProps) {
  return (
    <div className="bc-glegend" role="group" aria-label={title}>
      {edges.map((e) => (
        <span key={e.variant} className="bc-glegend__item">
          <EdgeSwatch variant={e.variant} />
          <span>{e.label}</span>
          {e.count !== undefined && <span className="bc-faint">{e.count}</span>}
        </span>
      ))}
      {extra?.map((x) => (
        <span key={x.label} className="bc-glegend__item">
          <EdgeSwatch variant="confirmed" cycle />
          <span>{x.label}</span>
        </span>
      ))}
      {nodes?.map((n) => (
        <span key={n.kind} className="bc-glegend__item" style={{ color: NODE_KINDS[n.kind].color }}>
          <NodeShapeGlyph kind={n.kind} />
          <span className="bc-muted">{n.label}</span>
        </span>
      ))}
    </div>
  );
}
