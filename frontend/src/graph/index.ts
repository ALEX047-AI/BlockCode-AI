/** Публичный API общего графового модуля (Architecture Map, Agent Studio, DB Designer). */
export type { GraphNodeKind, EdgeVariant, GNode, GEdge, GGroup, GraphModel, LensItem, LayoutDirection, LayoutResult, Box } from './types';
export { EDGE_STYLES, NODE_KINDS, ALL_NODE_KINDS, ALL_EDGE_VARIANTS, edgeStyle, edgeVariantOf, estimateNodeSize } from './styles';
export type { EdgeStyle, NodeShape } from './styles';
export {
  applyFilters,
  searchGraph,
  collapseGroups,
  bundleEdges,
  autoCollapsedGroups,
  neighborhood,
  stronglyConnected,
  markCycles,
  edgeTags,
  EMPTY_FILTERS,
  LARGE_GRAPH_NODES,
  GROUP_NODE_PREFIX,
} from './transform';
export type { GraphFilters, FocusDepth } from './transform';
export { layoutGraph, layoutKey, toElkGraph, fromElkGraph, setLayoutEngine, resetLayoutEngines, nodeSize } from './layout';
export type { LayoutEngine, LayoutOptions } from './layout';
export { useGraphLayout } from './useGraphLayout';
export { GraphCanvas, toReactFlow } from './GraphCanvas';
export type { GraphCanvasApi, GraphCanvasProps } from './GraphCanvas';
export { GraphNodeView, PackageFrame, NodeShapeGlyph, GraphHandles, GraphCallbacksContext, nodeStateClass } from './GraphNode';
export type { GraphNodeData, GraphCallbacks, GraphRfNode } from './GraphNode';
export { GraphEdgeView } from './GraphEdge';
export type { GraphEdgeData } from './GraphEdge';
export { Legend, EdgeSwatch } from './Legend';
export { graphToSvg, absoluteBoxes, domColorResolver, downloadSvg, downloadBlob, svgToPngBlob } from './export';
