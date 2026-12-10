/** Инспектор сущности карты: метаданные, координаты, происхождение, рёбра, «Показать в…», ревью AI-связей. */
import './i18n';
import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Focus, X } from 'lucide-react';
import { api } from '../../api/api';
import { qk } from '../../api/hooks';
import { isApiError } from '../../api/errors';
import type { UPGEdge, UPGGraph } from '../../api/types';
import { AiBadge, Button, Chip, EmptyState, StatusDot } from '../../ds';
import { EdgeSwatch, NodeShapeGlyph, type GEdge, type GraphModel } from '../../graph';
import { toast } from '../../state/notifications';
import { breadcrumb, useRevealItems } from '../../upg';
import { isAiEdge, isAiNode, kindOf, type UpgIndex } from './model';

interface Props {
  pid: string;
  ix: UpgIndex;
  graph: UPGGraph;
  model: GraphModel;
  selectedId: string | null;
  selectedEdgeId: string | null;
  lensId: string | null;
  onSelect: (id: string) => void;
  onLens: (id: string) => void;
}

function Row({ k, children }: { k: string; children: ReactNode }) {
  return (
    <div className="bc-arch-insp__row">
      <span className="bc-faint">{k}</span>
      <span className="bc-arch-insp__val">{children}</span>
    </div>
  );
}

export function useReviewEdge(pid: string) {
  const qc = useQueryClient();
  const { t: tr } = useTranslation();
  return useMutation({
    mutationFn: ({ edgeId, decision }: { edgeId: string; decision: 'confirm' | 'reject' }) => api.reviewEdge(pid, edgeId, decision),
    onSuccess: (_e, v) => {
      void qc.invalidateQueries({ queryKey: qk.graph(pid) });
      toast.ok(v.decision === 'confirm' ? tr('arch.inspector.confirmed') : tr('arch.inspector.rejected'));
    },
    onError: (e) => toast.err(tr('arch.inspector.reviewFailed'), { message: isApiError(e) ? e.message : String(e) }),
  });
}

function EdgeReview({ pid, edges }: { pid: string; edges: UPGEdge[] }) {
  const { t: tr } = useTranslation();
  const review = useReviewEdge(pid);
  const ai = edges.filter((e) => isAiEdge(e));
  if (ai.length === 0) return null;
  return (
    <div className="bc-arch-insp__ai">
      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <AiBadge />
        <span>{tr('arch.inspector.aiNote')}</span>
      </div>
      {typeof ai[0].attrs?.confidence_pct === 'number' && <span className="bc-faint">AI · {String(ai[0].attrs.confidence_pct)} %</span>}
      {ai.map((e) => {
        const state = e.attrs?.review as string | undefined;
        return (
          <div key={e.id} style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {state ? (
              <Chip dot={state === 'confirmed' ? 'ok' : 'err'}>{tr(`arch.inspector.reviewState.${state === 'confirmed' ? 'confirmed' : 'rejected'}`)}</Chip>
            ) : (
              <>
                <Button size="sm" icon={Check} loading={review.isPending && review.variables?.edgeId === e.id && review.variables.decision === 'confirm'} onClick={() => review.mutate({ edgeId: e.id, decision: 'confirm' })}>
                  {tr('arch.inspector.confirm')}
                </Button>
                <Button size="sm" icon={X} loading={review.isPending && review.variables?.edgeId === e.id && review.variables.decision === 'reject'} onClick={() => review.mutate({ edgeId: e.id, decision: 'reject' })}>
                  {tr('arch.inspector.reject')}
                </Button>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

function EdgeList({ title, edges, ix, side, onSelect }: { title: string; edges: GEdge[]; ix: UpgIndex; side: 'source' | 'target'; onSelect: (id: string) => void }) {
  const { t: tr } = useTranslation();
  return (
    <div>
      <div className="bc-label">{title} · {edges.length}</div>
      {edges.length === 0 ? (
        <div className="bc-faint" style={{ fontSize: 12 }}>{tr('arch.inspector.none')}</div>
      ) : (
        <ul className="bc-arch-insp__edges">
          {edges.map((e) => {
            const other = e[side];
            const n = ix.byId.get(other);
            return (
              <li key={e.id}>
                <button type="button" onClick={() => onSelect(other)}>
                  <EdgeSwatch variant={e.variant} cycle={e.cycle} />
                  {n && <NodeShapeGlyph kind={kindOf(n)} size={8} />}
                  <span className="bc-ellipsis bc-mono">{n ? n.qualname || n.name : other.replace(/^group:/, '')}</span>
                  {e.label && <span className="bc-faint">{e.label}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

export function ArchInspector({ pid, ix, graph, model, selectedId, selectedEdgeId, lensId, onSelect, onLens }: Props) {
  const { t: tr } = useTranslation();
  const node = selectedId ? ix.byId.get(selectedId) ?? null : null;
  const items = useRevealItems(selectedId ?? '', graph, pid);
  const edge = selectedEdgeId ? model.edges.find((e) => e.id === selectedEdgeId) ?? null : null;

  if (edge) {
    const upgIds = (edge.data?.upg as string[] | undefined) ?? edge.members ?? [edge.id];
    const upgEdges = upgIds.map((id) => graph.edges.find((e) => e.id === id)).filter((e): e is UPGEdge => !!e);
    const first = upgEdges[0];
    const s = ix.byId.get(edge.source);
    const t = ix.byId.get(edge.target);
    return (
      <div className="bc-arch-insp">
        <div className="bc-label">{tr('arch.inspector.edge')}</div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <EdgeSwatch variant={edge.variant} cycle={edge.cycle} />
          <strong>{tr(`arch.edgeVariant.${edge.variant}`)}</strong>
        </div>
        <Row k={tr('arch.inspector.from')}><button type="button" className="bc-arch-link" onClick={() => onSelect(edge.source)}>{s?.qualname || s?.name || edge.source}</button></Row>
        <Row k={tr('arch.inspector.to')}><button type="button" className="bc-arch-link" onClick={() => onSelect(edge.target)}>{t?.qualname || t?.name || edge.target}</button></Row>
        {first && <Row k={tr('arch.inspector.edgeKind')}>{[...new Set(upgEdges.map((e) => e.kind))].join(', ')}</Row>}
        {first && <Row k={tr('arch.inspector.origin')}>{[...new Set(upgEdges.map((e) => tr(`arch.origin.${e.origin}`)))].join(', ')}</Row>}
        {first && <Row k={tr('arch.inspector.confidence')}>{[...new Set(upgEdges.map((e) => tr(`arch.confidence.${e.confidence}`)))].join(', ')}</Row>}
        {edge.count !== undefined && <Row k={tr('arch.inspector.count')}>{edge.count}</Row>}
        {upgIds.length > 1 && <Row k={tr('arch.inspector.members')}>{upgIds.length}</Row>}
        {first?.attrs?.run_id !== undefined && <Row k={tr('arch.inspector.run')}><span className="bc-mono">{String(first.attrs.run_id)}</span></Row>}
        {first?.range && <Row k={tr('arch.inspector.file')}><span className="bc-mono">{first.range.file}:{first.range.line}</span></Row>}
        {edge.cycle && <StatusDot status="err">{tr('arch.inspector.cycle')}</StatusDot>}
        <EdgeReview pid={pid} edges={upgEdges} />
      </div>
    );
  }

  if (!selectedId) return <EmptyState title={tr('arch.inspector.empty')} />;
  const inModel = model.nodes.some((n) => n.id === selectedId);
  const incoming = model.edges.filter((e) => e.target === selectedId);
  const outgoing = model.edges.filter((e) => e.source === selectedId);
  const upgEdgesAll = graph.edges.filter((e) => (e.source === selectedId || e.target === selectedId) && isAiEdge(e));
  const canLens = !!node && (ix.childrenOf.get(node.id) ?? []).some((k) => ['Class', 'Function', 'Method', 'Variable'].includes(k.kind));
  return (
    <div className="bc-arch-insp">
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        {node && <NodeShapeGlyph kind={kindOf(node)} />}
        <strong className="bc-mono" style={{ overflowWrap: 'anywhere' }}>{node ? node.qualname || node.name : selectedId}</strong>
        {node && isAiNode(node) && <AiBadge />}
      </div>
      {node && <div className="bc-mono bc-faint" style={{ fontSize: 11 }}>{breadcrumb(node).join(' › ')}</div>}
      {node && (
        <>
          <Row k={tr('arch.inspector.kind')}>{node.kind}</Row>
          {node.file && <Row k={tr('arch.inspector.file')}><span className="bc-mono">{node.file}</span></Row>}
          {node.range && (
            <Row k={tr('arch.inspector.range')}>
              <span className="bc-mono">
                {node.range.line}:{node.range.col}
                {node.range.end_line ? ` – ${node.range.end_line}` : ''}
              </span>
            </Row>
          )}
          <Row k={tr('arch.inspector.origin')}>{tr(`arch.origin.${node.origin}`)}</Row>
          <Row k={tr('arch.inspector.confidence')}>
            <StatusDot status={node.confidence === 'confirmed' ? 'ok' : 'warn'}>{tr(`arch.confidence.${node.confidence}`)}</StatusDot>
          </Row>
        </>
      )}
      {!inModel && <div className="bc-faint" style={{ fontSize: 12 }}>{tr('arch.inspector.notInGraph')}</div>}
      {canLens && (
        <Button size="sm" variant={lensId === selectedId ? 'primary' : 'secondary'} pressed={lensId === selectedId} icon={Focus} onClick={() => onLens(selectedId)} title={tr('arch.lens.hint')}>
          {lensId === selectedId ? tr('arch.lens.close') : tr('arch.lens.open')}
        </Button>
      )}
      <EdgeList title={tr('arch.inspector.incoming')} edges={incoming} ix={ix} side="source" onSelect={onSelect} />
      <EdgeList title={tr('arch.inspector.outgoing')} edges={outgoing} ix={ix} side="target" onSelect={onSelect} />
      <EdgeReview pid={pid} edges={upgEdgesAll} />
      <div className="bc-label">{tr('arch.inspector.showIn')}</div>
      <div className="bc-arch-insp__reveal">
        {items.map((it) =>
          'onSelect' in it && it.id !== 'map' ? (
            <Button key={it.id} size="sm" icon={it.icon} disabledReason={it.disabled ? it.reason ?? tr('common.unavailable') : undefined} onClick={it.onSelect}>
              {it.label}
            </Button>
          ) : null,
        )}
      </div>
    </div>
  );
}
