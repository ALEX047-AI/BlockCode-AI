/**
 * reveal(entityId, projection): открыть студию-проекцию, выделить сущность и подсветить
 * её акцентной рамкой на 2 с (prefers-reduced-motion — статичная рамка).
 * История переходов (Alt ←/→) и «из: <студия> ← назад» в статус-баре.
 */
import { useEffect, useRef } from 'react';
import { create } from 'zustand';
import type { UPGGraph, UPGNode } from '../api/types';
import type { Projection, StudioId } from '../state/types';
import { useProjectStore } from '../state/project';
import { getSelection, selectEntity } from './selection';
import { findNode } from './graph';

/* ------------------------------------------------------------ регистрация */

export interface RevealContext {
  graph: UPGGraph | null;
  node: UPGNode | null;
}

/** Результат проверки: true — можно показать, строка — ключ i18n (или текст) причины. */
export type Availability = true | string;

export interface ProjectionHandler {
  /** Проверка доступности; без неё используется эвристика по графу. */
  canReveal?: (entityId: string, ctx: RevealContext) => Availability;
  /**
   * Показать сущность в студии. Может вернуть DOM-элемент — фундамент подсветит его сам.
   * Вызывается после перехода на маршрут студии.
   */
  reveal: (entityId: string) => HTMLElement | null | void | Promise<HTMLElement | null | void>;
}

const handlers = new Map<Projection, ProjectionHandler>();

/** Зарегистрировать обработчик проекции. Возвращает функцию снятия регистрации. */
export function registerProjection(projection: Projection, handler: ProjectionHandler): () => void {
  handlers.set(projection, handler);
  // Доставить отложенный reveal, если студия смонтировалась после перехода.
  const pending = useRevealStore.getState().pending;
  if (pending && pending.projection === projection) {
    useRevealStore.setState({ pending: null });
    void deliver(handler, pending.entityId, projection);
  }
  return () => {
    if (handlers.get(projection) === handler) handlers.delete(projection);
  };
}

export function hasProjectionHandler(p: Projection): boolean {
  return handlers.has(p);
}

/** Хук для студий: регистрирует обработчик на время монтирования. */
export function useRevealTarget(projection: Projection, handler: ProjectionHandler): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(
    () =>
      registerProjection(projection, {
        canReveal: handler.canReveal ? (id, ctx) => ref.current.canReveal?.(id, ctx) ?? true : undefined,
        reveal: (id) => ref.current.reveal(id),
      }),
    // Обработчик читается из ref; перерегистрация — только при смене проекции.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projection],
  );
}

/* ------------------------------------------------------------- навигация */

export interface RevealNavigator {
  navigate: (path: string) => void;
  currentPath: () => string;
}

let navigator: RevealNavigator | null = null;

/** Shell передаёт функцию навигации react-router (reveal вызывается и вне React). */
export function setRevealNavigator(n: RevealNavigator | null): void {
  navigator = n;
}

/* ---------------------------------------------------------------- стор */

export interface HistoryEntry {
  path: string;
  studio: StudioId | null;
  entityId: string | null;
}

export interface Highlight {
  entityId: string;
  projection: Projection;
  mode: 'flash' | 'static';
  token: number;
}

interface RevealState {
  back: HistoryEntry[];
  forward: HistoryEntry[];
  /** Студия, из которой пришли последним переходом reveal (для статус-бара). */
  cameFrom: HistoryEntry | null;
  highlight: Highlight | null;
  pending: { entityId: string; projection: Projection } | null;
}

export const useRevealStore = create<RevealState>(() => ({
  back: [],
  forward: [],
  cameFrom: null,
  highlight: null,
  pending: null,
}));

export const HIGHLIGHT_MS = 2000;
const HISTORY_LIMIT = 50;

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

let highlightSeq = 0;
let highlightTimer: ReturnType<typeof setTimeout> | null = null;

function startHighlight(entityId: string, projection: Projection): Highlight {
  const h: Highlight = { entityId, projection, mode: prefersReducedMotion() ? 'static' : 'flash', token: ++highlightSeq };
  if (highlightTimer) clearTimeout(highlightTimer);
  useRevealStore.setState({ highlight: h });
  highlightTimer = setTimeout(() => {
    if (useRevealStore.getState().highlight?.token === h.token) useRevealStore.setState({ highlight: null });
  }, HIGHLIGHT_MS);
  return h;
}

/** Подсветить DOM-элемент на 2 с (класс bc-reveal-flash или bc-reveal-static). */
export function flashElement(el: HTMLElement): void {
  const cls = prefersReducedMotion() ? 'bc-reveal-static' : 'bc-reveal-flash';
  el.classList.remove('bc-reveal-flash', 'bc-reveal-static');
  // перезапуск анимации
  void el.offsetWidth;
  el.classList.add(cls);
  try {
    el.scrollIntoView({ block: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  } catch {
    /* jsdom */
  }
  setTimeout(() => el.classList.remove(cls), HIGHLIGHT_MS);
}

/** Подсвечена ли сущность сейчас (для студий, рисующих подсветку сами). */
export function useRevealHighlight(): Highlight | null {
  return useRevealStore((s) => s.highlight);
}

async function deliver(handler: ProjectionHandler, entityId: string, projection: Projection): Promise<void> {
  startHighlight(entityId, projection);
  try {
    const el = await handler.reveal(entityId);
    if (el) flashElement(el);
  } catch {
    /* ошибка студии не должна ронять навигацию */
  }
}

/* ------------------------------------------------------- доступность */

const CODE_KINDS = new Set(['File', 'Module', 'Class', 'Function', 'Method', 'Variable', 'APIEndpoint', 'DataModel']);
const MAP_KINDS = new Set(['Package', 'Module', 'File', 'Class', 'Function', 'Method', 'APIEndpoint', 'DataModel', 'Agent', 'Tool', 'Workflow', 'UIComponent']);
const AGENT_KINDS = new Set(['Agent', 'Tool', 'Workflow']);
const APP_KINDS = new Set(['UIComponent', 'APIEndpoint', 'DataModel']);
const EXEC_KINDS = new Set(['Function', 'Method', 'Module', 'File', 'Variable', 'ExecutionEvent']);

/** Эвристика доступности по графу (если студия не дала canReveal). */
export function defaultAvailability(projection: Projection, ctx: RevealContext): Availability {
  const { node, graph } = ctx;
  if (!node) return 'reveal.reason.unknownEntity';
  const edges = graph?.edges.filter((e) => e.source === node.id || e.target === node.id) ?? [];
  switch (projection) {
    case 'code':
      if (!node.file && !node.range) return 'reveal.reason.noCode';
      return CODE_KINDS.has(node.kind) || node.kind === 'Block' ? true : 'reveal.reason.noCode';
    case 'blocks':
      if (node.kind === 'Block') return true;
      if (edges.some((e) => e.kind === 'MAPS_TO')) return true;
      return 'reveal.reason.noBlocks';
    case 'map':
      return MAP_KINDS.has(node.kind) ? true : 'reveal.reason.noMapNode';
    case 'exec':
      if (!EXEC_KINDS.has(node.kind)) return 'reveal.reason.notExecutable';
      return true;
    case 'agents':
      if (AGENT_KINDS.has(node.kind)) return true;
      if (edges.some((e) => e.origin === 'workflow')) return true;
      return 'reveal.reason.noAgent';
    case 'app':
      if (APP_KINDS.has(node.kind)) return true;
      if (edges.some((e) => e.origin === 'app_builder' || e.kind === 'GENERATED_FROM')) return true;
      return 'reveal.reason.noApp';
    default:
      return 'reveal.reason.unknownEntity';
  }
}

export function availability(projection: Projection, entityId: string, graph: UPGGraph | null): Availability {
  const ctx: RevealContext = { graph, node: findNode(graph, entityId) };
  const h = handlers.get(projection);
  if (h?.canReveal) return h.canReveal(entityId, ctx);
  // Без графа нельзя судить — разрешаем, студия покажет честное состояние сама.
  if (!graph) return true;
  return defaultAvailability(projection, ctx);
}

/* ---------------------------------------------------------------- reveal */

export interface RevealOptions {
  pid?: string;
  graph?: UPGGraph | null;
  /** Не записывать в историю (переходы назад/вперёд). */
  skipHistory?: boolean;
}

export type RevealResult = { ok: true } | { ok: false; reason: string };

function locationStudio(path: string): StudioId | null {
  const m = /^\/p\/[^/]+\/([^/?#]+)/.exec(path);
  if (m) return (['blocks', 'code', 'map', 'exec', 'agents', 'app'] as const).find((s) => s === m[1]) ?? null;
  return path === '/' ? 'hub' : null;
}

export function projectionPath(pid: string, projection: Projection): string {
  return `/p/${encodeURIComponent(pid)}/${projection}`;
}

export async function reveal(entityId: string, projection: Projection, opts: RevealOptions = {}): Promise<RevealResult> {
  const pid = opts.pid ?? useProjectStore.getState().activeProjectId;
  if (!pid) return { ok: false, reason: 'reveal.reason.noProject' };
  if (opts.graph !== undefined) {
    const a = availability(projection, entityId, opts.graph);
    if (a !== true) return { ok: false, reason: a };
  }
  const fromPath = navigator?.currentPath() ?? '/';
  const target = projectionPath(pid, projection);
  if (!opts.skipHistory) {
    const entry: HistoryEntry = { path: fromPath, studio: locationStudio(fromPath), entityId: getSelection()?.entityId ?? null };
    useRevealStore.setState((s) => ({
      back: [...s.back, entry].slice(-HISTORY_LIMIT),
      forward: [],
      cameFrom: entry.studio !== projection ? entry : s.cameFrom,
    }));
  }
  selectEntity(entityId, projection);
  if (fromPath !== target) navigator?.navigate(target);
  const handler = handlers.get(projection);
  if (handler && fromPath === target) {
    await deliver(handler, entityId, projection);
  } else if (handler) {
    // Студия уже зарегистрирована (смонтирована в фоне) — доставим после перехода.
    await Promise.resolve();
    await deliver(handlers.get(projection) ?? handler, entityId, projection);
  } else {
    useRevealStore.setState({ pending: { entityId, projection } });
    startHighlight(entityId, projection);
  }
  return { ok: true };
}

/** Назад по истории переходов (Alt ←). */
export function goBack(): boolean {
  const { back } = useRevealStore.getState();
  const entry = back[back.length - 1];
  if (!entry || !navigator) return false;
  const cur = navigator.currentPath();
  const curEntry: HistoryEntry = { path: cur, studio: locationStudio(cur), entityId: getSelection()?.entityId ?? null };
  useRevealStore.setState((s) => ({
    back: s.back.slice(0, -1),
    forward: [...s.forward, curEntry],
    cameFrom: s.back.length > 1 ? s.back[s.back.length - 2] : null,
  }));
  if (entry.entityId) selectEntity(entry.entityId, entry.studio ?? 'shell');
  navigator.navigate(entry.path);
  return true;
}

/** Вперёд по истории переходов (Alt →). */
export function goForward(): boolean {
  const { forward } = useRevealStore.getState();
  const entry = forward[forward.length - 1];
  if (!entry || !navigator) return false;
  const cur = navigator.currentPath();
  const curEntry: HistoryEntry = { path: cur, studio: locationStudio(cur), entityId: getSelection()?.entityId ?? null };
  useRevealStore.setState((s) => ({
    forward: s.forward.slice(0, -1),
    back: [...s.back, curEntry].slice(-HISTORY_LIMIT),
    cameFrom: curEntry,
  }));
  if (entry.entityId) selectEntity(entry.entityId, entry.studio ?? 'shell');
  navigator.navigate(entry.path);
  return true;
}

/** Сброс (для тестов и смены проекта). */
export function resetRevealState(): void {
  handlers.clear();
  if (highlightTimer) clearTimeout(highlightTimer);
  useRevealStore.setState({ back: [], forward: [], cameFrom: null, highlight: null, pending: null });
}
