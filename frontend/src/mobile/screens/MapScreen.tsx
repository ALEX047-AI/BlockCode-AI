/**
 * Mob-2 / Mob-6: Карта на телефоне. «Список» — DrillDownList по уровням UPG (проект → модули →
 * классы → функции) с соседями по направлениям; «Карта» — упрощённый read-only вид уровня.
 * Касание узла — лист с переходами, длительное касание — контекстное меню.
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Code, Map as MapIcon, RefreshCw, Sparkles } from 'lucide-react';
import { Banner, Button, ContextMenu, EmptyState, SegmentedControl, SkeletonRows, type MenuEntry } from '../../ds';
import type { UPGGraph, UPGNode } from '../../api/types';
import { useAnalyzeProject, useProjectGraph, selectEntity } from '../../upg';
import { useMt } from '../i18n';
import { childrenOf, kindColorVar, neighborsOf, pathTo, rootOf, shapeGlyph, shortName, type Neighbor } from '../lib/drill';
import { AppBar, ListRow, MSheet, SectionTitle, errText } from '../ui';

export default function MapScreen({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const graphQ = useProjectGraph(pid);
  const analyze = useAnalyzeProject(pid);
  const graph = graphQ.data?.graph ?? null;
  const root = rootOf(graph);
  const current = params.get('n') ?? root?.id ?? null;
  const mode = (params.get('view') === 'map' ? 'map' : 'list') as 'list' | 'map';
  const setNode = (id: string) => {
    const next = new URLSearchParams(params);
    next.set('n', id);
    setParams(next);
    selectEntity(id, 'map');
  };
  const setMode = (v: 'list' | 'map') => {
    const next = new URLSearchParams(params);
    if (v === 'map') next.set('view', 'map');
    else next.delete('view');
    setParams(next, { replace: true });
  };
  const stale = Object.keys(graphQ.data?.stale ?? {}).length;
  const crumbs = current ? pathTo(graph, current) : [];
  const node = graph?.nodes.find((n) => n.id === current) ?? null;
  const parent = crumbs.length > 1 ? crumbs[crumbs.length - 2] : null;

  return (
    <div className="bc-m-screen" data-testid="m-map">
      <AppBar
        title={mt('map.title')}
        subtitle={crumbs.map((c) => shortName(c)).join(' › ')}
        onBack={parent ? () => setNode(parent.id) : () => navigate(`/?p=${encodeURIComponent(pid)}`)}
      />
      <div className="bc-m-pad">
        <SegmentedControl
          label={mt('map.mode')}
          value={mode}
          onChange={setMode}
          options={[
            { value: 'list', label: mt('map.list') },
            { value: 'map', label: mt('map.map') },
          ]}
        />
      </div>
      <div className="bc-m-scroll" data-m-scroll>
        {graphQ.isLoading && <div className="bc-m-pad"><SkeletonRows rows={8} height={32} /></div>}
        {graphQ.error && <div className="bc-m-pad"><Banner kind="err" title={mt('map.loadFailed')}>{errText(graphQ.error)}</Banner></div>}
        {graphQ.data === null && (
          <EmptyState
            icon={MapIcon}
            title={mt('map.noGraph')}
            description={mt('map.noGraphDesc')}
            actions={<Button variant="primary" size="lg" icon={RefreshCw} loading={analyze.isPending} onClick={() => analyze.mutate()} data-testid="m-analyze">{mt('map.analyze')}</Button>}
          />
        )}
        {analyze.error && <div className="bc-m-pad"><Banner kind="err">{errText(analyze.error)}</Banner></div>}
        {stale > 0 && graph && (
          <div className="bc-m-pad">
            <Banner kind="warn" actions={<Button size="sm" icon={RefreshCw} loading={analyze.isPending} onClick={() => analyze.mutate()}>{mt('map.reanalyze')}</Button>}>
              {mt('map.stale', { count: stale })}
            </Banner>
          </div>
        )}
        {graph && node && (mode === 'list' ? <DrillDownList pid={pid} graph={graph} nodeId={node.id} onOpen={setNode} /> : <MiniMap graph={graph} nodeId={node.id} onOpen={setNode} />)}
      </div>
    </div>
  );
}

export interface DrillDownListProps {
  pid: string;
  graph: UPGGraph;
  nodeId: string;
  onOpen: (id: string) => void;
}

/** Список уровня UPG: «Содержит», «Зависит от / вызывает», «Используется в». */
export function DrillDownList({ pid, graph, nodeId, onOpen }: DrillDownListProps) {
  const mt = useMt();
  const navigate = useNavigate();
  const node = graph.nodes.find((n) => n.id === nodeId) ?? null;
  const children = useMemo(() => childrenOf(graph, nodeId), [graph, nodeId]);
  const nb = useMemo(() => neighborsOf(graph, nodeId), [graph, nodeId]);
  const [sheet, setSheet] = useState<{ node: UPGNode; anchor: HTMLElement | null } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; node: UPGNode } | null>(null);
  if (!node) return null;
  const openCode = (n: UPGNode) => {
    if (!n.file) return;
    const line = n.range?.line ? `&line=${n.range.line}` : '';
    navigate(`/p/${encodeURIComponent(pid)}/code?f=${encodeURIComponent(n.file)}${line}`);
  };
  const tap = (n: UPGNode, el: HTMLElement | null) => {
    if (childrenOf(graph, n.id).length > 0) onOpen(n.id);
    else setSheet({ node: n, anchor: el });
  };
  const menuItems: MenuEntry[] = menu
    ? [
        { id: 'open', label: mt('map.open'), icon: MapIcon, onSelect: () => onOpen(menu.node.id) },
        { id: 'code', label: mt('map.toCode'), icon: Code, disabled: !menu.node.file, reason: menu.node.file ? undefined : mt('map.noCode'), onSelect: () => openCode(menu.node) },
        { id: 'ai', label: mt('map.askAi'), icon: Sparkles, onSelect: () => navigate(`?n=${encodeURIComponent(menu.node.id)}&tab=ai&ctx=${encodeURIComponent(menu.node.qualname || menu.node.name)}`) },
      ]
    : [];
  const neighborRow = (x: Neighbor, dir: 'out' | 'in') => (
    <ListRow
      key={`${dir}:${x.kind}:${x.node.id}`}
      data-testid={`m-edge-${dir}-${x.node.name}`}
      leading={<NodeGlyph node={x.node} />}
      title={`${dir === 'out' ? '→' : '←'} ${shortName(x.node)}`}
      subtitle={`${mt(`map.edge.${x.kind}`)}${x.count > 1 ? ` ×${x.count}` : ''} · ${x.edge.confidence === 'confirmed' ? mt('map.confirmed') : mt('map.inferred')}${x.edge.dynamic ? ` · ${mt('map.dynamic')}` : ''}`}
      trailing={x.ai ? <span className="bc-m-ai-tag">AI</span> : undefined}
      chevron
      onTap={() => onOpen(x.node.id)}
      onLongPress={(pos) => setMenu({ ...pos, node: x.node })}
    />
  );
  return (
    <div data-testid="m-drilldown">
      <div className="bc-m-pad bc-m-nodehead">
        <NodeGlyph node={node} />
        <div>
          <div className="bc-m-nodehead__name">{shortName(node)}</div>
          <div className="bc-faint">{mt(`map.kind.${node.kind}`)}{node.file ? ` · ${node.file}${node.range?.line ? `:${node.range.line}` : ''}` : ''}</div>
        </div>
        {node.file && <Button size="lg" icon={Code} onClick={() => openCode(node)}>{mt('map.toCode')}</Button>}
      </div>
      {children.length > 0 && (
        <>
          <SectionTitle>{mt('map.contains', { count: children.length })}</SectionTitle>
          {children.map((c) => (
            <ListRow
              key={c.id}
              data-testid={`m-node-${c.name}`}
              leading={<NodeGlyph node={c} />}
              title={shortName(c)}
              subtitle={`${mt(`map.kind.${c.kind}`)}${childrenOf(graph, c.id).length ? ` · ${mt('map.items', { count: childrenOf(graph, c.id).length })}` : ''}`}
              chevron
              onTap={() => tap(c, null)}
              onLongPress={(pos) => setMenu({ ...pos, node: c })}
            />
          ))}
        </>
      )}
      <SectionTitle>{mt('map.dependsOn', { count: nb.outgoing.length })}</SectionTitle>
      {nb.outgoing.length === 0 && <p className="bc-m-pad bc-faint">{mt('map.none')}</p>}
      {nb.outgoing.map((x) => neighborRow(x, 'out'))}
      <SectionTitle>{mt('map.usedBy', { count: nb.incoming.length })}</SectionTitle>
      {nb.incoming.length === 0 && <p className="bc-m-pad bc-faint">{mt('map.none')}</p>}
      {nb.incoming.map((x) => neighborRow(x, 'in'))}
      <MSheet open={!!sheet} onClose={() => setSheet(null)} title={sheet ? shortName(sheet.node) : ''} anchor={sheet?.anchor}>
        {sheet && (
          <>
            <p className="bc-faint bc-m-para">{sheet.node.qualname}</p>
            <div className="bc-m-sheetactions">
              <Button size="lg" icon={MapIcon} onClick={() => { onOpen(sheet.node.id); setSheet(null); }}>{mt('map.open')}</Button>
              <Button size="lg" icon={Code} disabledReason={sheet.node.file ? undefined : mt('map.noCode')} onClick={() => openCode(sheet.node)}>{mt('map.toCode')}</Button>
            </div>
          </>
        )}
      </MSheet>
      <ContextMenu state={menu} items={menuItems} onClose={() => setMenu(null)} label={mt('map.menu')} />
    </div>
  );
}

function NodeGlyph({ node }: { node: UPGNode }) {
  return (
    <span className="bc-m-glyph" style={{ color: kindColorVar(node.kind) }} aria-hidden="true">
      {shapeGlyph(node.kind)}
    </span>
  );
}

/**
 * Упрощённая карта уровня (только просмотр): узел в центре, вложенные сущности сеткой,
 * входящие соседи слева, исходящие справа. Касание узла — переход к нему.
 */
export function MiniMap({ graph, nodeId, onOpen }: { graph: UPGGraph; nodeId: string; onOpen: (id: string) => void }) {
  const mt = useMt();
  const node = graph.nodes.find((n) => n.id === nodeId);
  const children = childrenOf(graph, nodeId).slice(0, 12);
  const nb = neighborsOf(graph, nodeId);
  const ins = nb.incoming.slice(0, 6);
  const outs = nb.outgoing.slice(0, 6);
  if (!node) return null;
  const W = 360;
  const boxW = 104;
  const boxH = 34;
  const cols = 3;
  const childRows = Math.ceil(children.length / cols);
  const sideRows = Math.max(ins.length, outs.length, 1);
  const H = 70 + Math.max(sideRows * 44, 50) + childRows * 44 + 20;
  const cx = W / 2 - boxW / 2;
  const cy = 20;
  const box = (n: UPGNode, x: number, y: number, key: string, emph = false) => (
    <g
      key={key}
      role="button"
      tabIndex={0}
      aria-label={`${mt(`map.kind.${n.kind}`)} ${shortName(n)}`}
      className={`bc-m-minimap__node${emph ? ' bc-m-minimap__node--current' : ''}`}
      onClick={() => onOpen(n.id)}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen(n.id)}
    >
      <rect x={x} y={y} width={boxW} height={boxH} rx={n.kind === 'Class' ? 10 : n.kind === 'Function' || n.kind === 'Method' ? 17 : 4} style={{ stroke: kindColorVar(n.kind) }} />
      <text x={x + boxW / 2} y={y + boxH / 2 + 4} textAnchor="middle">{`${shapeGlyph(n.kind)} ${shortName(n).slice(0, 12)}`}</text>
    </g>
  );
  const sideY = (i: number) => cy + 60 + i * 44;
  return (
    <div className="bc-m-pad" data-testid="m-minimap">
      <svg className="bc-m-minimap" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={mt('map.mapAria', { name: shortName(node) })}>
        {ins.map((x, i) => (
          <line key={`li${i}`} className={`bc-m-minimap__edge${x.ai ? ' bc-m-minimap__edge--ai' : ''}`} x1={8 + boxW} y1={sideY(i) + boxH / 2} x2={cx} y2={cy + boxH / 2} />
        ))}
        {outs.map((x, i) => (
          <line key={`lo${i}`} className={`bc-m-minimap__edge${x.ai ? ' bc-m-minimap__edge--ai' : ''}`} x1={cx + boxW} y1={cy + boxH / 2} x2={W - 8 - boxW} y2={sideY(i) + boxH / 2} />
        ))}
        {box(node, cx, cy, 'cur', true)}
        {ins.map((x, i) => box(x.node, 8, sideY(i), `in${i}`))}
        {outs.map((x, i) => box(x.node, W - 8 - boxW, sideY(i), `out${i}`))}
        {children.map((c, i) => box(c, 8 + (i % cols) * (boxW + 18), 70 + Math.max(sideRows * 44, 50) + Math.floor(i / cols) * 44, `c${i}`))}
      </svg>
      <p className="bc-faint bc-m-para">{mt('map.readOnly')}</p>
    </div>
  );
}
