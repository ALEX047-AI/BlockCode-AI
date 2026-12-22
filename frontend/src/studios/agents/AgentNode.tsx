/**
 * AgentNode — узел графа workflow: верхняя полоса цвета категории, заголовок и тип, сводка
 * конфигурации, порты входов (слева) и выходов (справа) с типами, состояние запуска ✓ ● ✕ ⏸ ⊘.
 */
import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Issue, NodeStatus, NodeTypeSpec, Port, WfNode } from './types';
import { NODE_GLYPH, NODE_TONE, categoryColor, nodeSummary } from './model';
import { typeLabel, useAT } from './i18n';

export interface AgentNodeData extends Record<string, unknown> {
  node: WfNode;
  spec?: NodeTypeSpec;
  inputs: Port[];
  outputs: Port[];
  status?: NodeStatus;
  statusError?: string | null;
  issues: Issue[];
  /** Причина недоступности интеграции (LLM без AI) — показывается до запуска. */
  unavailable?: string | null;
  revealed?: boolean;
}

export type AgentFlowNode = Node<AgentNodeData, 'agent'>;

function AgentNodeImpl({ data, selected }: NodeProps<AgentFlowNode>) {
  const at = useAT();
  const { node, spec, inputs, outputs, status, issues } = data;
  const hasError = issues.some((i) => i.level === 'error');
  const hasWarn = !hasError && issues.length > 0;
  const tone = status ? NODE_TONE[status] : null;
  const glyph = status ? NODE_GLYPH[status] : '';
  const rows = Math.max(inputs.length, outputs.length);
  const cls = [
    'ag-node',
    selected && 'ag-node--selected',
    hasError && 'ag-node--error',
    hasWarn && 'ag-node--warn',
    status && `ag-node--st-${status}`,
    data.revealed && 'ag-node--revealed',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cls} data-testid={`ag-node-${node.id}`} data-status={status ?? ''} data-type={node.type}>
      <div className="ag-node__strip" style={{ background: categoryColor(spec?.category ?? '') }} />
      <div className="ag-node__head">
        <span className="ag-node__type" title={node.type}>{node.title ? typeLabel(at, node.type) : ''}</span>
        {status && glyph && (
          <span className={`ag-node__glyph ag-tone--${tone}`} title={at(`status.${status}`)} aria-label={at(`status.${status}`)}>
            {glyph}
          </span>
        )}
        {status === 'blocked' && <span className="ag-node__badge ag-tone--warn">{at('status.blocked')}</span>}
      </div>
      <div className="ag-node__title">{node.title || typeLabel(at, node.type) || spec?.title || node.id}</div>
      <div className="ag-node__summary">{nodeSummary(node) || ' '}</div>
      {(data.unavailable || (status === 'blocked' && data.statusError)) && (
        <div className="ag-node__reason ag-tone--warn" title={data.statusError ?? data.unavailable ?? ''}>
          {status === 'blocked' ? data.statusError : data.unavailable}
        </div>
      )}
      {status === 'error' && data.statusError && (
        <div className="ag-node__reason ag-tone--err" title={data.statusError}>
          {data.statusError}
        </div>
      )}
      {rows > 0 && (
        <div className="ag-node__ports">
          {Array.from({ length: rows }).map((_, i) => {
            const inp = inputs[i];
            const out = outputs[i];
            return (
              <div className="ag-node__port-row" key={i}>
                <span className="ag-node__port ag-node__port--in">
                  {inp && (
                    <>
                      <Handle
                        type="target"
                        position={Position.Left}
                        id={inp.name}
                        className={`ag-handle ag-handle--${inp.type}`}
                        title={`${inp.name}: ${inp.type}`}
                      />
                      <span className="ag-node__pname">{inp.name}</span>
                      <span className="ag-node__ptype">{inp.type}</span>
                    </>
                  )}
                </span>
                <span className="ag-node__port ag-node__port--out">
                  {out && (
                    <>
                      <span className="ag-node__ptype">{out.type}</span>
                      <span className="ag-node__pname">{out.name}</span>
                      <Handle
                        type="source"
                        position={Position.Right}
                        id={out.name}
                        className={`ag-handle ag-handle--${out.type}`}
                        title={`${out.name}: ${out.type}`}
                      />
                    </>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export const AgentNode = memo(AgentNodeImpl);
export const nodeTypes = { agent: AgentNode };
