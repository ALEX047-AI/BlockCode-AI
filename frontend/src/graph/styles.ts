/** Стили узлов и рёбер из токенов дизайна (только var(--token)). */
import type { EdgeVariant, GraphNodeKind } from './types';

export interface EdgeStyle {
  stroke: string;
  width: number;
  /** stroke-dasharray; undefined — сплошная. */
  dash?: string;
  linecap?: 'round' | 'butt';
}

/** tokens.json → semantic.edge. */
export const EDGE_STYLES: Record<EdgeVariant, EdgeStyle> = {
  confirmed: { stroke: 'var(--fg2)', width: 2 },
  heuristic: { stroke: 'var(--fg3)', width: 2, dash: '6 4' },
  aiInferred: { stroke: 'var(--ai)', width: 2, dash: '6 4' },
  dynamic: { stroke: 'var(--ok)', width: 3, dash: '0.1 6', linecap: 'round' },
  focus: { stroke: 'var(--acc)', width: 3 },
  bundle: { stroke: 'var(--fg3)', width: 3 },
};

export function edgeStyle(variant: EdgeVariant, cycle = false): EdgeStyle {
  const base = EDGE_STYLES[variant];
  return cycle && variant !== 'focus' ? { ...base, stroke: 'var(--err)' } : base;
}

export type NodeShape = 'square' | 'diamond' | 'circle' | 'bar' | 'outline' | 'house' | 'dot';

/** Форма и цвет по виду узла (DS-Graph). */
export const NODE_KINDS: Record<GraphNodeKind, { color: string; shape: NodeShape; glyph: string }> = {
  mod: { color: 'var(--n-mod)', shape: 'square', glyph: '□' },
  cls: { color: 'var(--n-cls)', shape: 'diamond', glyph: '◇' },
  fn: { color: 'var(--n-fn)', shape: 'circle', glyph: '○' },
  dat: { color: 'var(--n-dat)', shape: 'bar', glyph: '▬' },
  ui: { color: 'var(--n-ui)', shape: 'outline', glyph: '▢' },
  ag: { color: 'var(--n-ag)', shape: 'house', glyph: '⌂' },
  ext: { color: 'var(--n-ext)', shape: 'dot', glyph: '·' },
};

export const ALL_NODE_KINDS: GraphNodeKind[] = ['mod', 'cls', 'fn', 'dat', 'ui', 'ag', 'ext'];
export const ALL_EDGE_VARIANTS: EdgeVariant[] = ['confirmed', 'heuristic', 'aiInferred', 'dynamic'];

/** Вариант ребра по признакам источника данных. */
export function edgeVariantOf(e: { dynamic?: boolean; aiInferred?: boolean; confidence?: 'confirmed' | 'inferred' | string }): EdgeVariant {
  if (e.dynamic) return 'dynamic';
  if (e.aiInferred) return 'aiInferred';
  if (e.confidence && e.confidence !== 'confirmed') return 'heuristic';
  return 'confirmed';
}

/** Оценка размера узла по тексту (моноширинный шрифт ≈ 7.2 px на символ). */
export function estimateNodeSize(label: string, sublabel?: string, lensRows = 0): { width: number; height: number } {
  const chars = Math.max(label.length + 4, (sublabel?.length ?? 0) + 2);
  const width = Math.min(320, Math.max(150, Math.round(chars * 7.4 + 34)));
  const height = 48 + (lensRows > 0 ? lensRows * 20 + 12 : 0);
  return { width, height };
}
