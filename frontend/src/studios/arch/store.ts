/**
 * Состояние карты: режим, группировка, фильтры, поиск, выделение, фокус, линза, свёрнутые группы.
 * Выделение и фильтры общие для всех режимов — сохраняются при переключении режима.
 * Настройки вида (режим, фильтры, раскладка) запоминаются в localStorage.
 */
import { create } from 'zustand';
import type { EdgeVariant, FocusDepth, GraphNodeKind, LayoutDirection } from '../../graph';
import type { GroupBy, MapMode } from './model';

export interface MapViewState {
  pid: string | null;
  mode: MapMode;
  groupBy: GroupBy;
  direction: LayoutDirection;
  hiddenNodeKinds: GraphNodeKind[];
  hiddenEdgeVariants: EdgeVariant[];
  hiddenEdgeTags: string[];
  query: string;
  selectedId: string | null;
  selectedEdgeId: string | null;
  focusDepth: FocusDepth;
  lensId: string | null;
  /** Группы, свёрнутые пользователем. */
  collapsed: string[];
  /** Группы, раскрытые пользователем при автосвёртке большого графа. */
  expanded: string[];
}

interface MapActions {
  setPid: (pid: string) => void;
  setMode: (m: MapMode) => void;
  setGroupBy: (g: GroupBy) => void;
  setDirection: (d: LayoutDirection) => void;
  toggleNodeKind: (k: GraphNodeKind) => void;
  toggleEdgeVariant: (v: EdgeVariant) => void;
  toggleEdgeTag: (t: string) => void;
  resetFilters: () => void;
  setQuery: (q: string) => void;
  selectNode: (id: string | null) => void;
  selectEdge: (id: string | null) => void;
  setFocusDepth: (d: FocusDepth) => void;
  toggleLens: (id: string | null) => void;
  toggleGroup: (groupId: string, autoCollapsed: boolean) => void;
}

const STORAGE_KEY = 'bc.map.view';
const DEFAULT_TAGS = ['review:rejected'];

type Persisted = Pick<MapViewState, 'mode' | 'groupBy' | 'direction' | 'hiddenNodeKinds' | 'hiddenEdgeVariants' | 'hiddenEdgeTags' | 'focusDepth'>;

function load(): Partial<Persisted> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Partial<Persisted>) : {};
  } catch {
    return {};
  }
}

function save(s: MapViewState): void {
  try {
    const p: Persisted = {
      mode: s.mode,
      groupBy: s.groupBy,
      direction: s.direction,
      hiddenNodeKinds: s.hiddenNodeKinds,
      hiddenEdgeVariants: s.hiddenEdgeVariants,
      hiddenEdgeTags: s.hiddenEdgeTags,
      focusDepth: s.focusDepth,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* хранилище недоступно — вид не запоминается */
  }
}

export const INITIAL_MAP_STATE: MapViewState = {
  pid: null,
  mode: 'modules',
  groupBy: 'package',
  direction: 'RIGHT',
  hiddenNodeKinds: [],
  hiddenEdgeVariants: [],
  hiddenEdgeTags: DEFAULT_TAGS,
  query: '',
  selectedId: null,
  selectedEdgeId: null,
  focusDepth: 'all',
  lensId: null,
  collapsed: [],
  expanded: [],
};

const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

export const useMapStore = create<MapViewState & MapActions>((set) => ({
  ...INITIAL_MAP_STATE,
  ...load(),
  setPid: (pid) =>
    set((s) => (s.pid === pid ? s : { ...s, pid, selectedId: null, selectedEdgeId: null, lensId: null, collapsed: [], expanded: [], query: '' })),
  setMode: (mode) => set({ mode, lensId: null }),
  setGroupBy: (groupBy) => set({ groupBy, collapsed: [], expanded: [] }),
  setDirection: (direction) => set({ direction }),
  toggleNodeKind: (k) => set((s) => ({ hiddenNodeKinds: toggle(s.hiddenNodeKinds, k) })),
  toggleEdgeVariant: (v) => set((s) => ({ hiddenEdgeVariants: toggle(s.hiddenEdgeVariants, v) })),
  toggleEdgeTag: (t) => set((s) => ({ hiddenEdgeTags: toggle(s.hiddenEdgeTags, t) })),
  resetFilters: () => set({ hiddenNodeKinds: [], hiddenEdgeVariants: [], hiddenEdgeTags: DEFAULT_TAGS, query: '' }),
  setQuery: (query) => set({ query }),
  selectNode: (selectedId) => set((s) => ({ selectedId, selectedEdgeId: null, lensId: s.lensId === selectedId ? s.lensId : null })),
  selectEdge: (selectedEdgeId) => set({ selectedEdgeId }),
  setFocusDepth: (focusDepth) => set({ focusDepth }),
  toggleLens: (id) => set((s) => ({ lensId: s.lensId === id ? null : id })),
  toggleGroup: (groupId, autoCollapsed) =>
    set((s) =>
      autoCollapsed
        ? { expanded: toggle(s.expanded, groupId) }
        : { collapsed: toggle(s.collapsed, groupId) },
    ),
}));

useMapStore.subscribe((s, p) => {
  if (
    s.mode !== p.mode ||
    s.groupBy !== p.groupBy ||
    s.direction !== p.direction ||
    s.hiddenNodeKinds !== p.hiddenNodeKinds ||
    s.hiddenEdgeVariants !== p.hiddenEdgeVariants ||
    s.hiddenEdgeTags !== p.hiddenEdgeTags ||
    s.focusDepth !== p.focusDepth
  )
    save(s);
});
