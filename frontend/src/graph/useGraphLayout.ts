/** Хук раскладки: пересчитывает ELK только при изменении структуры модели (layoutKey). */
import { useEffect, useRef, useState } from 'react';
import { layoutGraph, layoutKey, type LayoutOptions } from './layout';
import type { GraphModel, LayoutDirection, LayoutResult } from './types';

export interface GraphLayoutState {
  layout: LayoutResult | null;
  pending: boolean;
  error: string | null;
}

export function useGraphLayout(model: GraphModel, direction: LayoutDirection, opts: Omit<LayoutOptions, 'direction'> = {}): GraphLayoutState {
  const key = layoutKey(model, direction);
  const [state, setState] = useState<GraphLayoutState & { key: string | null }>({ layout: null, pending: true, error: null, key: null });
  const modelRef = useRef(model);
  modelRef.current = model;
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, pending: true, error: null }));
    layoutGraph(modelRef.current, { ...opts, direction })
      .then((layout) => alive && setState({ layout, pending: false, error: null, key }))
      .catch((e: unknown) => alive && setState((s) => ({ ...s, pending: false, error: e instanceof Error ? e.message : String(e) })));
    return () => {
      alive = false;
    };
    // opts — примитивы раскладки; пересчёт только по ключу структуры
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { layout: state.layout, pending: state.pending, error: state.error };
}
