/**
 * Холст графа на React Flow: узлы GraphNode, рамки PackageFrame, рёбра GraphEdge, мини-карта,
 * масштаб, подписи рёбер только с масштаба ≥ labelsMinZoom (по умолчанию 60 %).
 * Раскладку (LayoutResult) считает вызывающий — см. useGraphLayout.
 */
import '@xyflow/react/dist/base.css';
import './graph.css';
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type ComponentType, type ReactNode, type Ref } from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  MiniMap,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useNodesInitialized,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
  type NodeTypes,
  type EdgeTypes,
  type Viewport,
} from '@xyflow/react';

/**
 * Отступ «Вписать». В @xyflow 13 число в padding — пиксели (0.15 округлялось до 0: граф упирался в края
 * холста и уходил под мини-карту), доля задаётся строкой с «%». Снизу запас больше: там легенда и мини-карта,
 * сверху — строка раскладки и кнопки масштаба.
 */
const FIT_PADDING = { top: '56px', bottom: '84px', left: '5%', right: '5%' } as const;
/** С мини-картой (160 px в правом нижнем углу) снизу оставляется её высота. */
const FIT_PADDING_MINIMAP = { ...FIT_PADDING, bottom: '176px' } as const;
import { GraphCallbacksContext, GraphNodeView, PackageFrame, type GraphCallbacks, type GraphNodeData } from './GraphNode';
import { GraphEdgeView, type GraphEdgeData } from './GraphEdge';
import { NODE_KINDS, edgeStyle } from './styles';
import type { GraphModel, LayoutDirection, LayoutResult } from './types';

export interface GraphCanvasApi {
  /** Центрировать узел; вернуть его DOM-элемент (для подсветки reveal). */
  centerOn: (id: string, zoom?: number) => HTMLElement | null;
  fit: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  getZoom: () => number;
}

export interface GraphCanvasProps {
  model: GraphModel;
  layout: LayoutResult | null;
  direction: LayoutDirection;
  selectedId?: string | null;
  selectedEdgeId?: string | null;
  /** Узлы в фокусе (остальные приглушены); null — фокус на весь граф. */
  focus?: Set<string> | null;
  /** Совпадения поиска (остальные приглушены, если набор не пуст). */
  matches?: Set<string> | null;
  /** Узел, подсвеченный reveal. */
  flashId?: string | null;
  onSelectNode?: (id: string | null) => void;
  onSelectEdge?: (id: string) => void;
  /** Двойной щелчок по узлу. */
  onOpenNode?: (id: string) => void;
  callbacks?: GraphCallbacks;
  /** Дополнительные типы узлов (например, 'bccode' — фреймы кода). */
  nodeTypes?: Record<string, ComponentType<NodeProps<Node<GraphNodeData>>>>;
  labelsMinZoom?: number;
  minimap?: boolean;
  ariaLabel: string;
  apiRef?: Ref<GraphCanvasApi | null>;
  onZoomChange?: (zoom: number) => void;
  /** Ключ повторного «вписать» (меняется при смене режима/раскладки). */
  fitKey?: string;
  children?: ReactNode;
  className?: string;
}

const GROUP_PREFIX = 'grp:';

interface BuildArgs {
  model: GraphModel;
  layout: LayoutResult;
  direction: LayoutDirection;
  selectedId?: string | null;
  selectedEdgeId?: string | null;
  focus?: Set<string> | null;
  matches?: Set<string> | null;
  flashId?: string | null;
}

/** Преобразовать модель + раскладку в узлы/рёбра React Flow (чистая функция, тестируется). */
export function toReactFlow({ model, layout, direction, selectedId, selectedEdgeId, focus, matches, flashId }: BuildArgs): {
  nodes: Node[];
  edges: Edge<GraphEdgeData>[];
} {
  const hasMatches = !!matches && matches.size > 0;
  const nodes: Node[] = [];
  const groupHasVisible = new Map<string, boolean>();
  for (const n of model.nodes) {
    if (n.group) groupHasVisible.set(n.group, (groupHasVisible.get(n.group) ?? false) || !focus || focus.has(n.id));
  }
  for (const g of model.groups) {
    const box = layout.groups[g.id];
    if (!box) continue;
    nodes.push({
      id: GROUP_PREFIX + g.id,
      type: 'bcgroup',
      position: { x: box.x, y: box.y },
      style: { width: box.width, height: box.height },
      width: box.width,
      height: box.height,
      data: { group: g, dim: focus ? !groupHasVisible.get(g.id) : false },
      selectable: false,
      draggable: false,
      focusable: false,
      zIndex: -1,
    });
  }
  for (const n of model.nodes) {
    const box = layout.nodes[n.id];
    if (!box) continue;
    const inGroup = !!n.group && !!layout.groups[n.group];
    const dim = (focus ? !focus.has(n.id) : false) || (hasMatches ? !matches!.has(n.id) : false);
    const data: GraphNodeData = {
      node: n,
      direction,
      selected: n.id === selectedId,
      dim,
      match: hasMatches && matches!.has(n.id),
      flash: n.id === flashId,
    };
    nodes.push({
      id: n.id,
      type: n.view ?? 'bcnode',
      position: { x: box.x, y: box.y },
      parentId: inGroup ? GROUP_PREFIX + n.group : undefined,
      extent: inGroup ? 'parent' : undefined,
      style: { width: box.width, height: box.height },
      width: box.width,
      height: box.height,
      data,
      selected: n.id === selectedId,
      draggable: false,
    });
  }
  const placed = new Set(nodes.map((n) => n.id));
  const edges: Edge<GraphEdgeData>[] = [];
  for (const e of model.edges) {
    if (!placed.has(e.source) || !placed.has(e.target)) continue;
    const touches = !!selectedId && (e.source === selectedId || e.target === selectedId);
    const dim = (focus ? !(focus.has(e.source) && focus.has(e.target)) : false) || (hasMatches && !touches && !(matches!.has(e.source) && matches!.has(e.target)));
    const st = edgeStyle(touches || e.id === selectedEdgeId ? 'focus' : e.variant, e.cycle);
    edges.push({
      id: e.id,
      source: e.source,
      target: e.target,
      type: 'bcedge',
      data: { edge: e, focus: touches, dim, selected: e.id === selectedEdgeId },
      markerEnd: { type: MarkerType.ArrowClosed, color: st.stroke, width: 14, height: 14 },
      selected: e.id === selectedEdgeId,
      zIndex: touches ? 2 : 1,
    });
  }
  return { nodes, edges };
}

const BASE_NODE_TYPES: NodeTypes = { bcnode: GraphNodeView as NodeTypes[string], bcgroup: PackageFrame as NodeTypes[string] };
const EDGE_TYPES: EdgeTypes = { bcedge: GraphEdgeView as EdgeTypes[string] };

function Inner(props: GraphCanvasProps) {
  const { model, layout, direction, labelsMinZoom = 0.6, minimap = true } = props;
  const fitPadding = minimap ? FIT_PADDING_MINIMAP : FIT_PADDING;
  const rf = useReactFlow();
  const [zoom, setZoom] = useState(1);
  const host = useRef<HTMLDivElement>(null);
  const nodeTypes = useMemo<NodeTypes>(
    () => ({ ...BASE_NODE_TYPES, ...((props.nodeTypes ?? {}) as NodeTypes) }),
    // nodeTypes должен быть стабильным; студии передают константу
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.nodeTypes],
  );

  const { nodes, edges } = useMemo(
    () =>
      layout
        ? toReactFlow({ model, layout, direction, selectedId: props.selectedId, selectedEdgeId: props.selectedEdgeId, focus: props.focus, matches: props.matches, flashId: props.flashId })
        : { nodes: [], edges: [] },
    [model, layout, direction, props.selectedId, props.selectedEdgeId, props.focus, props.matches, props.flashId],
  );

  // Автовписывание: после раскладки и при изменении размера холста (док, панель фильтров, поворот
  // планшета), пока пользователь сам не сдвинул/не масштабировал вид и не было перехода к узлу.
  const autoFit = useRef(true);
  const nodesReady = useNodesInitialized();
  const centerOn = useCallback(
    (id: string, z?: number): HTMLElement | null => {
      autoFit.current = false;
      const n = rf.getInternalNode(id);
      if (n) {
        const p = n.internals.positionAbsolute;
        const w = n.measured.width ?? n.width ?? 160;
        const h = n.measured.height ?? n.height ?? 48;
        void rf.setCenter(p.x + w / 2, p.y + h / 2, { zoom: z ?? Math.max(rf.getZoom(), 0.9), duration: 250 });
      }
      const el = host.current?.querySelector<HTMLElement>(`.react-flow__node[data-id="${cssEscape(id)}"]`);
      return el ?? null;
    },
    [rf],
  );

  useImperativeHandle(
    props.apiRef,
    () => ({
      centerOn,
      fit: () => {
        autoFit.current = true;
        void rf.fitView({ padding: fitPadding, duration: 200 });
      },
      zoomIn: () => void rf.zoomIn({ duration: 150 }),
      zoomOut: () => void rf.zoomOut({ duration: 150 }),
      getZoom: () => rf.getZoom(),
    }),
    [rf, centerOn, fitPadding],
  );

  // Вписать граф после новой раскладки/смены режима — когда размеры узлов уже измерены
  // (до измерения fitView считает по условным размерам и граф выходит за край холста).
  useEffect(() => {
    autoFit.current = true;
  }, [layout, props.fitKey]);
  useEffect(() => {
    if (!layout) return;
    const t = setTimeout(() => void rf.fitView({ padding: fitPadding, maxZoom: 1.1 }), 30);
    return () => clearTimeout(t);
  }, [layout, props.fitKey, rf, nodesReady, fitPadding]);
  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(() => {
      if (!autoFit.current) return;
      clearTimeout(t);
      t = setTimeout(() => void rf.fitView({ padding: fitPadding, maxZoom: 1.1 }), 80);
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      clearTimeout(t);
    };
  }, [rf, fitPadding]);

  const onMove = useCallback(
    (_: unknown, vp: Viewport) => {
      setZoom(vp.zoom);
      props.onZoomChange?.(vp.zoom);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.onZoomChange],
  );

  const far = zoom < labelsMinZoom;
  return (
    <div ref={host} className={`bc-graph${far ? ' bc-graph--far' : ''}${props.className ? ` ${props.className}` : ''}`} data-zoom={zoom.toFixed(2)}>
      <GraphCallbacksContext.Provider value={props.callbacks ?? {}}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={EDGE_TYPES}
          onNodeClick={(_, n) => {
            if (n.type === 'bcgroup') return;
            props.onSelectNode?.(n.id);
          }}
          onNodeDoubleClick={(_, n) => {
            if (n.type !== 'bcgroup') props.onOpenNode?.(n.id);
          }}
          onEdgeClick={(_, e) => props.onSelectEdge?.(e.id)}
          onPaneClick={() => props.onSelectNode?.(null)}
          onMove={onMove}
          onMoveStart={(e) => {
            // e есть только у действий пользователя (колесо, перетаскивание); программные fitView/setCenter — без события.
            if (e) autoFit.current = false;
          }}
          onInit={(inst) => setZoom(inst.getZoom())}
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable
          minZoom={0.1}
          maxZoom={2.5}
          attributionPosition="bottom-center"
          aria-label={props.ariaLabel}
          zoomOnDoubleClick={false}
          fitView
          fitViewOptions={{ padding: fitPadding }}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1} color="var(--line2)" />
          {minimap && (
            <MiniMap
              pannable
              zoomable
              position="bottom-right"
              bgColor="var(--sunken)"
              maskColor="color-mix(in srgb, var(--bg) 60%, transparent)"
              maskStrokeColor="var(--acc)"
              nodeColor={(n) => {
                if (n.type === 'bcgroup') return 'transparent';
                const d = n.data as GraphNodeData | undefined;
                if (!d?.node) return 'var(--fg3)';
                if (d.selected) return 'var(--acc)';
                if (d.node.error) return 'var(--err)';
                return NODE_KINDS[d.node.kind].color;
              }}
              nodeStrokeColor={(n) => (n.type === 'bcgroup' ? 'var(--line2)' : 'transparent')}
              ariaLabel={props.ariaLabel}
            />
          )}
          {props.children && <Panel position="bottom-left">{props.children}</Panel>}
        </ReactFlow>
      </GraphCallbacksContext.Provider>
    </div>
  );
}

function cssEscape(s: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&');
}

/** Холст графа (свой ReactFlowProvider). */
export function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <Inner {...props} />
    </ReactFlowProvider>
  );
}
