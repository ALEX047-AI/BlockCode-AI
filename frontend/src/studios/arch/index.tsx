/**
 * Architecture Map (маршрут /p/:pid/map): карта проекта по реальному UPG на React Flow + ELK.
 * Режимы: обзор, модули, классы, вызовы, исполнение (динамические рёбра), код на холсте.
 */
import './i18n';
import './arch.css';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Activity, Download, Maximize, Minus, Network, Plus, RefreshCw, Search, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { api } from '../../api/api';
import { isApiError } from '../../api/errors';
import type { UPGGraph } from '../../api/types';
import { Banner, Button, Checkbox, Chip, EmptyState, IconButton, Input, Menu, SegmentedControl, Select, SkeletonRows, Spinner, useMenuAnchor } from '../../ds';
import {
  ALL_EDGE_VARIANTS,
  ALL_NODE_KINDS,
  GraphCanvas,
  Legend,
  NodeShapeGlyph,
  EdgeSwatch,
  domColorResolver,
  downloadBlob,
  downloadSvg,
  graphToSvg,
  svgToPngBlob,
  useGraphLayout,
  type GraphCanvasApi,
  type GraphNodeData,
  type GraphCallbacks,
} from '../../graph';
import type { Node, NodeProps } from '@xyflow/react';
import { useCommand } from '../../shell/commands';
import { toast } from '../../state/notifications';
import { useProjectStore } from '../../state/project';
import { reveal, selectEntity, useAnalyzeProject, useProjectGraph, useRevealHighlight, useRevealTarget, useSelection } from '../../upg';
import { CodeFrame, CodeFrameContext } from './CodeFrame';
import { ArchInspector } from './Inspector';
import { MAP_MODES, indexUpg, mapEntityId, modeForEntity, resolveFrame, type GroupBy, type MapMode, type UpgIndex } from './model';
import { useMapStore } from './store';
import { computeMapView, countKinds } from './view';

/** Ключи команд палитры (словарь arch — в i18n.ts студии). */
const CMD = { fit: 'arch.commands.fit', analyze: 'arch.commands.analyze', cat: 'arch.commands.cat' } as const;

const NODE_TYPES = { bccode: CodeFrame as unknown as ComponentType<NodeProps<Node<GraphNodeData>>> };

/** Узлы последнего упавшего запуска (кадр ошибки) — для красной рамки в режимах вызовов/исполнения. */
function useLastRunErrorIds(pid: string, ix: UpgIndex | null): Set<string> {
  const runs = useQuery({ queryKey: ['project', pid, 'runs'], queryFn: ({ signal }) => api.listRuns(pid, signal), staleTime: 15_000 });
  const last = runs.data?.find((r) => r.status !== 'cancelled');
  const run = useQuery({
    queryKey: ['project', pid, 'run', last?.run_id ?? ''],
    queryFn: ({ signal }) => api.getRun(pid, last!.run_id, signal),
    enabled: !!last && last.status === 'error',
    staleTime: Infinity,
  });
  return useMemo(() => {
    const out = new Set<string>();
    const err = run.data?.error;
    if (!err || !ix) return out;
    const frame = err.traceback[err.traceback.length - 1];
    const n = frame ? resolveFrame(ix, frame.file, frame.func.split('.').length > 1 ? frame.func : frame.func) : null;
    if (n) out.add(n.id);
    return out;
  }, [run.data, ix]);
}

/** Дождаться DOM-элемента узла (раскладка асинхронна). */
async function waitForNode(get: () => HTMLElement | null, timeoutMs = 4000): Promise<HTMLElement | null> {
  const t0 = performance.now();
  for (;;) {
    const el = get();
    if (el) return el;
    if (performance.now() - t0 > timeoutMs) return null;
    await new Promise((r) => setTimeout(r, 60));
  }
}

function openInCode(entityId: string, file: string, line: number) {
  const ps = useProjectStore.getState();
  ps.openFile(file, { preview: false });
  ps.setCursor({ line, col: 1 });
  void reveal(entityId, 'code');
}

export default function ArchitectureStudio({ pid }: StudioProps) {
  const { t: tr } = useTranslation();
  const navigate = useNavigate();
  const graphQ = useProjectGraph(pid);
  const analyze = useAnalyzeProject(pid);
  const s = useMapStore();
  const canvasApi = useRef<GraphCanvasApi | null>(null);
  const highlight = useRevealHighlight();
  const globalSel = useSelection();
  // Фильтры и раскладка — по кнопке «Настроить вид»; по умолчанию вся ширина отдана карте.
  const [showFilters, setShowFilters] = useState(false);

  useEffect(() => s.setPid(pid), [pid]); // eslint-disable-line react-hooks/exhaustive-deps

  const graph: UPGGraph | null = graphQ.data?.graph ?? null;
  const ix = useMemo(() => (graph ? indexUpg(graph) : null), [graph]);
  const errorIds = useLastRunErrorIds(pid, ix);
  const trFn = useCallback((k: string, o?: Record<string, unknown>) => String(tr(k, (o ?? {}) as Record<string, string>)), [tr]);

  const view = useMemo(
    () =>
      graph && ix
        ? computeMapView(
            graph,
            {
              mode: s.mode,
              groupBy: s.groupBy,
              hiddenNodeKinds: s.hiddenNodeKinds,
              hiddenEdgeVariants: s.hiddenEdgeVariants,
              hiddenEdgeTags: s.hiddenEdgeTags,
              query: s.query,
              selectedId: s.selectedId,
              focusDepth: s.focusDepth,
              lensId: s.lensId,
              collapsed: s.collapsed,
              expanded: s.expanded,
            },
            trFn,
            { errorIds, ix },
          )
        : null,
    [graph, ix, s.mode, s.groupBy, s.hiddenNodeKinds, s.hiddenEdgeVariants, s.hiddenEdgeTags, s.query, s.selectedId, s.focusDepth, s.lensId, s.collapsed, s.expanded, trFn, errorIds],
  );
  const emptyModel = useMemo(() => ({ nodes: [], edges: [], groups: [] }), []);
  const layoutState = useGraphLayout(view?.model ?? emptyModel, s.direction);
  const matchSet = useMemo(() => (view && view.matches.length ? new Set(view.matches) : null), [view]);
  const counts = useMemo(() => (view ? countKinds(view.base) : null), [view]);

  // Внешний выбор (другая студия/палитра) → выделение на карте, если узел есть в режиме.
  useEffect(() => {
    if (!globalSel || globalSel.source === 'map' || !ix) return;
    const id = mapEntityId(ix, globalSel.entityId, s.mode);
    if (view?.model.nodes.some((n) => n.id === id)) s.selectNode(id);
  }, [globalSel]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectNode = useCallback(
    (id: string | null) => {
      useMapStore.getState().selectNode(id);
      if (id && !id.startsWith('group:')) selectEntity(id, 'map');
    },
    [],
  );

  // Проекция reveal 'map'.
  useRevealTarget('map', {
    reveal: async (entityId) => {
      const index = graph ? indexUpg(graph) : null;
      const st = useMapStore.getState();
      const target = index ? mapEntityId(index, entityId, st.mode) : entityId;
      const node = index?.byId.get(target) ?? null;
      const mode = modeForEntity(node, st.mode);
      if (mode !== st.mode) st.setMode(mode);
      st.selectNode(target);
      const el = await waitForNode(() => canvasApi.current?.centerOn(target) ?? null);
      return el;
    },
  });

  useCommand({ id: 'map.fit', title: CMD.fit, titleKey: true, category: CMD.cat, run: () => canvasApi.current?.fit() });
  useCommand({ id: 'map.analyze', title: CMD.analyze, titleKey: true, category: CMD.cat, run: () => runAnalyze() });

  const runAnalyze = () =>
    analyze.mutate(undefined, {
      onSuccess: () => toast.ok(tr('arch.analyzed')),
      onError: (e) => toast.err(tr('arch.analyzeFailed'), { message: isApiError(e) ? e.message : String(e) }),
    });

  const callbacks: GraphCallbacks = useMemo(
    () => ({
      onToggleGroup: (gid) => useMapStore.getState().toggleGroup(gid, view?.autoCollapsed.includes(gid) ?? false),
      onLensItem: (_n, item) => {
        selectNode(item);
        void reveal(item, 'code');
      },
      labels: { collapse: tr('arch.group.collapse'), expand: tr('arch.group.expand') },
    }),
    [view?.autoCollapsed, tr, selectNode],
  );
  const frameCtx = useMemo(() => ({ pid, openAt: (id: string, file: string, line: number) => openInCode(id, file, line) }), [pid]);

  const onOpenNode = (id: string) => {
    const n = ix?.byId.get(id);
    if (!n) return;
    if (n.file) openInCode(id, n.file, n.range?.line ?? 1);
    else void reveal(id, 'code');
  };

  /* -------------------------------------------------------- экспорт */
  const exportMenu = useMenuAnchor<HTMLButtonElement>();
  const doExport = async (kind: 'json' | 'svg' | 'png') => {
    try {
      if (kind === 'json') await api.exportGraph(pid);
      else if (view && layoutState.layout) {
        const svg = graphToSvg(view.model, layoutState.layout, s.direction, domColorResolver());
        if (kind === 'svg') downloadSvg(svg, `${pid}-${s.mode}.svg`);
        else downloadBlob(await svgToPngBlob(svg), `${pid}-${s.mode}.png`);
      }
      toast.ok(tr('arch.export.done'));
    } catch (e) {
      toast.err(tr('arch.export.failed'), { message: isApiError(e) ? e.message : String(e) });
    }
  };

  /* ---------------------------------------------------- состояния */
  if (graphQ.isLoading) return <div style={{ padding: 16 }}><SkeletonRows rows={10} /></div>;
  if (graphQ.error) {
    return (
      <div style={{ padding: 16 }}>
        <Banner kind="err" title={tr('arch.loadError')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void graphQ.refetch()}>{tr('common.retry')}</Button>}>
          {isApiError(graphQ.error) ? graphQ.error.message : String(graphQ.error)}
        </Banner>
      </div>
    );
  }
  const notBuilt = !graph || graph.nodes.length === 0;
  if (notBuilt) {
    return (
      <EmptyState
        icon={Network}
        title={tr('arch.empty.title')}
        description={tr('arch.empty.desc')}
        actions={
          <Button variant="primary" icon={Search} loading={analyze.isPending} onClick={runAnalyze}>
            {tr('arch.empty.analyze')}
          </Button>
        }
      />
    );
  }

  const stale = Object.entries(graphQ.data?.stale ?? {});
  const layout = layoutState.layout;
  const v = view!;
  const flashId = highlight?.projection === 'map' ? highlight.entityId : null;

  const legendEdges = (['confirmed', 'heuristic', 'aiInferred', 'dynamic', 'focus', 'bundle'] as const).map((variant) => ({ variant, label: tr(`arch.edgeVariant.${variant}`) }));

  return (
    <div className="bc-arch" data-mode={s.mode}>
      {/* -------------------------------------------- панель режимов */}
      <div className="bc-arch__bar" role="toolbar" aria-label={tr('arch.modes.label')}>
        <div style={{ width: 210 }} data-testid="arch-mode">
          <Select
            aria-label={tr('arch.modes.label')}
            value={s.mode}
            onChange={(m) => s.setMode(m as MapMode)}
            options={MAP_MODES.map((m) => ({ value: m, label: tr(`arch.modes.${m}`) }))}
          />
        </div>
        <div className="bc-arch__search">
            <Input size="sm" search sans placeholder={tr('arch.search.placeholder')} aria-label={tr('arch.search.label')} value={s.query} onChange={(e) => s.setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && v.matches[0]) {
                  selectNode(v.matches[0]);
                  canvasApi.current?.centerOn(v.matches[0]);
                }
              }}
            />
        </div>
        {s.query && <span className="bc-faint bc-arch__hint">{v.matches.length ? tr('arch.search.matches', { count: v.matches.length }) : tr('arch.search.none')}</span>}
        <div className="bc-arch__spacer" />
        <Button size="sm" variant="ghost" icon={SlidersHorizontal} pressed={showFilters} onClick={() => setShowFilters((v) => !v)}>
          {tr('arch.filters.title')}
        </Button>
        <Button ref={exportMenu.ref as RefObject<HTMLButtonElement>} size="sm" icon={Download} onClick={exportMenu.toggle} aria-haspopup="menu" aria-expanded={exportMenu.open}>
          {tr('arch.export.label')}
        </Button>
        {exportMenu.open && (
          <Menu
            label={tr('arch.export.label')}
            position={exportMenu.position}
            onClose={exportMenu.close}
            items={[
              { id: 'json', label: tr('arch.export.json'), onSelect: () => void doExport('json') },
              { id: 'svg', label: tr('arch.export.svg'), onSelect: () => void doExport('svg'), disabled: !layout },
              { id: 'png', label: tr('arch.export.png'), onSelect: () => void doExport('png'), disabled: !layout },
            ]}
          />
        )}
        <Button size="sm" icon={RefreshCw} loading={analyze.isPending} onClick={runAnalyze}>
          {tr('arch.stale.refresh')}
        </Button>
      </div>

      <div className={`bc-arch__body${showFilters ? '' : ' no-side'}`}>
        {/* ------------------------------------------------ фильтры */}
        {showFilters && <aside className="bc-arch__side" aria-label={tr('arch.filters.title')}>
          <div className="bc-label">{tr('arch.layout.label')}</div>
          <div className="bc-arch__frow">
            <Select
            aria-label={tr('arch.layout.label')}
            value={s.direction}
            onChange={(d) => s.setDirection(d)}
            options={[
              { value: 'RIGHT', label: `${tr('arch.layout.label')}: ${tr('arch.layout.right')}` },
              { value: 'DOWN', label: `${tr('arch.layout.label')}: ${tr('arch.layout.down')}` },
            ]}
          />
          </div>
          <div className="bc-arch__frow">
            <Select
            aria-label={tr('arch.group.label')}
            value={s.groupBy}
            onChange={(g) => s.setGroupBy(g as GroupBy)}
            options={(['package', 'file', 'none'] as const).map((g) => ({ value: g, label: `${tr('arch.group.label')}: ${tr(`arch.group.${g}`)}` }))}
          />
          </div>

          <div className="bc-label">{tr('arch.filters.nodes')}</div>
          {ALL_NODE_KINDS.filter((k) => (counts?.nodes[k] ?? 0) > 0 || s.hiddenNodeKinds.includes(k)).map((k) => (
            <div key={k} className="bc-arch__frow">
              <Checkbox checked={!s.hiddenNodeKinds.includes(k)} onChange={() => s.toggleNodeKind(k)} label={<span className="bc-arch__flabel"><NodeShapeGlyph kind={k} />{tr(`arch.kinds.${k}`)}</span>} />
              <span className="bc-faint">{counts?.nodes[k] ?? 0}</span>
            </div>
          ))}

          <div className="bc-label">{tr('arch.filters.edges')}</div>
          {ALL_EDGE_VARIANTS.map((ev) => (
            <div key={ev} className="bc-arch__frow">
              <Checkbox checked={!s.hiddenEdgeVariants.includes(ev)} onChange={() => s.toggleEdgeVariant(ev)} label={<span className="bc-arch__flabel"><EdgeSwatch variant={ev} />{tr(`arch.edgeVariant.${ev}`)}</span>} />
              <span className="bc-faint">{counts?.edges[ev] ?? 0}</span>
            </div>
          ))}

          <div className="bc-label">{tr('arch.filters.confidence')}</div>
          {(['confirmed', 'inferred'] as const).map((c) => (
            <div key={c} className="bc-arch__frow">
              <Checkbox checked={!s.hiddenEdgeTags.includes(`confidence:${c}`)} onChange={() => s.toggleEdgeTag(`confidence:${c}`)} label={tr(`arch.confidence.${c}`)} />
              <span className="bc-faint">{counts?.tags[`confidence:${c}`] ?? 0}</span>
            </div>
          ))}

          <div className="bc-label">{tr('arch.filters.origin')}</div>
          {(['static_analysis', 'execution', 'ai', 'blocks', 'workflow', 'app_builder'] as const)
            .filter((o) => (counts?.tags[`origin:${o}`] ?? 0) > 0 || s.hiddenEdgeTags.includes(`origin:${o}`))
            .map((o) => (
              <div key={o} className="bc-arch__frow">
                <Checkbox checked={!s.hiddenEdgeTags.includes(`origin:${o}`)} onChange={() => s.toggleEdgeTag(`origin:${o}`)} label={tr(`arch.origin.${o}`)} />
                <span className="bc-faint">{counts?.tags[`origin:${o}`] ?? 0}</span>
              </div>
            ))}
          <div className="bc-arch__frow">
            <Checkbox checked={s.hiddenEdgeTags.includes('review:rejected')} onChange={() => s.toggleEdgeTag('review:rejected')} label={tr('arch.filters.hideRejected')} />
            <span className="bc-faint">{counts?.tags['review:rejected'] ?? 0}</span>
          </div>

          <div className="bc-label">{tr('arch.focus.label')}</div>
          <SegmentedControl
            label={tr('arch.focus.label')}
            value={String(s.focusDepth) as '1' | '2' | 'all'}
            onChange={(d) => s.setFocusDepth(d === 'all' ? 'all' : (Number(d) as 1 | 2))}
            options={[
              { value: '1', label: tr('arch.focus.one') },
              { value: '2', label: tr('arch.focus.two') },
              { value: 'all', label: tr('arch.focus.all') },
            ]}
          />
          <Button size="sm" variant="ghost" onClick={() => s.resetFilters()}>{tr('arch.filters.reset')}</Button>
        </aside>}

        {/* ------------------------------------------------- холст */}
        <section className="bc-arch__canvas">
          {stale.length > 0 && (
            <div className="bc-arch__banner">
              <Banner
                kind="warn"
                title={tr('arch.stale.title')}
                actions={<Button size="sm" variant="primary" icon={RefreshCw} loading={analyze.isPending} onClick={runAnalyze}>{tr('arch.stale.refresh')}</Button>}
              >
                {tr('arch.stale.desc', { files: stale.map(([f, st]) => `${f} (${tr(`arch.stale.${st}`)})`).join(', ') })}
              </Banner>
            </div>
          )}
          {v.autoCollapsed.length > 0 && (
            <div className="bc-arch__banner"><Banner kind="info">{tr('arch.group.autoCollapsed', { count: 150 })}</Banner></div>
          )}
          {s.mode === 'canvas' && v.total > v.model.nodes.length && (
            <div className="bc-arch__banner"><Banner kind="info">{tr('arch.empty.canvasLimit', { shown: v.model.nodes.length, total: v.total })}</Banner></div>
          )}
          <div className={`bc-arch__graph${stale.length ? ' is-stale' : ''}`}>
            {v.model.nodes.length === 0 ? (
              s.mode === 'exec' ? (
                <EmptyState icon={Activity} title={tr('arch.empty.exec')} description={tr('arch.empty.execDesc')}
                  actions={<Button variant="primary" onClick={() => navigate(`/p/${encodeURIComponent(pid)}/exec`)}>{tr('arch.empty.goExec')}</Button>} />
              ) : (
                <EmptyState title={tr('arch.empty.mode')} description={tr('arch.empty.modeDesc')} />
              )
            ) : (
              <CodeFrameContext.Provider value={frameCtx}>
                <GraphCanvas
                  model={v.model}
                  layout={layout}
                  direction={s.direction}
                  selectedId={s.selectedId}
                  selectedEdgeId={s.selectedEdgeId}
                  focus={v.focus}
                  matches={matchSet}
                  flashId={flashId}
                  onSelectNode={selectNode}
                  onSelectEdge={(id) => s.selectEdge(id)}
                  onOpenNode={onOpenNode}
                  callbacks={callbacks}
                  nodeTypes={NODE_TYPES}
                  ariaLabel={tr('arch.title')}
                  apiRef={canvasApi}
                  fitKey={s.mode}
                >
                  <Legend title={tr('arch.legend.title')} edges={legendEdges} extra={v.cycles.length ? [{ label: tr('arch.legend.cycle'), swatch: 'cycle' }] : undefined} />
                </GraphCanvas>
              </CodeFrameContext.Provider>
            )}
            {(s.selectedId || s.selectedEdgeId) && ix && graph && (
              <aside className="bc-arch__insp" aria-label={tr('arch.inspector.title')} data-testid="map-inspector">
                <div className="bc-arch__insphead">
                  <span className="bc-label">{tr('arch.inspector.title')}</span>
                  <IconButton icon={X} size="sm" label={tr('common.close')} onClick={() => { s.selectNode(null); s.selectEdge(null); }} />
                </div>
                <ArchInspector
                  pid={pid}
                  ix={ix}
                  graph={graph}
                  model={v.model}
                  selectedId={s.selectedId}
                  selectedEdgeId={s.selectedEdgeId}
                  lensId={s.lensId}
                  onSelect={(id) => {
                    selectNode(id);
                    canvasApi.current?.centerOn(id);
                  }}
                  onLens={(id) => s.toggleLens(id)}
                />
              </aside>
            )}
            <div className="bc-arch__zoom">
              <IconButton icon={Minus} label={tr('arch.zoom.out')} size="sm" onClick={() => canvasApi.current?.zoomOut()} />
              <IconButton icon={Plus} label={tr('arch.zoom.in')} size="sm" onClick={() => canvasApi.current?.zoomIn()} />
              <Button size="sm" icon={Maximize} onClick={() => canvasApi.current?.fit()}>{tr('arch.zoom.fit')}</Button>
            </div>
            <div className="bc-arch__status bc-mono" aria-live="polite">
              {layoutState.pending ? (
                <span><Spinner size={12} /> {tr('arch.layout.running')}</span>
              ) : layoutState.error ? (
                <span className="bc-err-text">{tr('arch.layout.failed')}: {layoutState.error}</span>
              ) : (
                null
              )}
              <span>{tr('arch.stats', { nodes: v.model.nodes.length, edges: v.model.edges.length })}</span>
              {v.cycles.length > 0 && <Chip dot="err">{tr('arch.cycles', { count: v.cycles.length })}</Chip>}
              {stale.length > 0 && <Chip dot="warn"><TriangleAlert size={12} /> {tr('arch.stale.title')}</Chip>}
            </div>
          </div>
        </section>

      </div>
    </div>
  );
}
