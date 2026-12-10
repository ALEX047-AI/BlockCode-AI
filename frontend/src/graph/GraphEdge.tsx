/** Ребро графа: стиль по semantic.edge, подпись (видна с масштаба 60 %), пучок «×N», цикл. */
import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type Edge, type EdgeProps } from '@xyflow/react';
import { edgeStyle } from './styles';
import type { GEdge } from './types';

export interface GraphEdgeData extends Record<string, unknown> {
  edge: GEdge;
  focus?: boolean;
  dim?: boolean;
  selected?: boolean;
}

export type GraphRfEdge = Edge<GraphEdgeData, 'bcedge'>;

export const GraphEdgeView = memo(function GraphEdgeView(props: EdgeProps<GraphRfEdge>) {
  const { sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, data, markerEnd, id } = props;
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });
  if (!data) return null;
  const e = data.edge;
  const st = edgeStyle(data.focus || data.selected ? 'focus' : e.variant, e.cycle);
  const label = e.label;
  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        interactionWidth={14}
        className={`bc-gedge bc-gedge--${e.variant}${data.dim ? ' is-dim' : ''}${e.cycle ? ' is-cycle' : ''}`}
        style={{
          stroke: st.stroke,
          strokeWidth: st.width,
          strokeDasharray: st.dash,
          strokeLinecap: st.linecap ?? 'butt',
          opacity: data.dim ? 0.18 : 1,
        }}
      />
      {label && (
        <EdgeLabelRenderer>
          <div
            className={`bc-gedge__label${e.variant === 'bundle' ? ' is-bundle' : ''}${e.variant === 'aiInferred' ? ' is-ai' : ''}${e.variant === 'dynamic' ? ' is-dyn' : ''}${e.cycle ? ' is-cycle' : ''}${data.dim ? ' is-dim' : ''}`}
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
});
