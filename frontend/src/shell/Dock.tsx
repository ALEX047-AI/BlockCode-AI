/**
 * Док на dockview: левая (дерево проекта), центр (студия), правая (инспектор/AI),
 * нижняя (Консоль приложения, Output, Problems, Execution Trace, Variables, Logs).
 * Изменение размеров и перетаскивание — средствами dockview; сворачивание — двойной
 * щелчок по заголовку группы; компоновка сохраняется по студиям (BC-TC-073).
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { createDockview, type DockviewApi, type IContentRenderer } from 'dockview';
import 'dockview/dist/styles/dockview.css';
import { PanelBottom, PanelLeft, PanelRight, X } from 'lucide-react';
import { EmptyState, IconButton, Tabs } from '../ds';
import { useUiStore } from '../state/ui';
import type { Projection } from '../state/types';
import { CENTER_PANEL_ID, panelsFor, useDockRegistry, getDockPanel, type DockPanelDef, type SideRegion } from './dockRegistry';
import { isLayoutCompatible, loadLayout, saveLayout } from './layout';
import { BC_EVENTS, onBcEvent } from './events';
import { useLayer } from '../ds/layers';
import './dock.css';

export interface DockProps {
  studio: Projection;
  pid: string;
  center: ReactNode;
  /** compact (1024–1279): правая панель — поверх, дерево свёрнуто, компоновка не сохраняется. */
  mode?: 'full' | 'compact';
}

interface PortalTarget {
  id: string;
  element: HTMLElement;
}

const SIZES = { left: 240, right: 300, bottom: 170 } as const;
const MIN_SIDE = 200;
const MIN_BOTTOM = 96;

function titleOf(def: DockPanelDef, t: (k: string) => string): string {
  return def.titleKey ? t(def.title) : def.title;
}

/** Построить компоновку по умолчанию для студии. */
function buildDefault(api: DockviewApi, studio: Projection, t: (k: string) => string, includeRight: boolean): void {
  api.addPanel({ id: CENTER_PANEL_ID, component: CENTER_PANEL_ID, title: t('dock.center') });
  const add = (region: SideRegion, position: { direction: 'left' | 'right' | 'below' }) => {
    const defs = panelsFor(studio, region);
    let first: string | null = null;
    for (const d of defs) {
      if (!first) {
        api.addPanel({
          id: d.id,
          component: d.id,
          title: titleOf(d, t),
          position: region === 'bottom' ? { referencePanel: CENTER_PANEL_ID, direction: 'below' } : { direction: position.direction as 'left' | 'right' },
          initialWidth: region === 'bottom' ? undefined : SIZES[region],
          initialHeight: region === 'bottom' ? SIZES.bottom : undefined,
          inactive: true,
        });
        first = d.id;
      } else {
        api.addPanel({ id: d.id, component: d.id, title: titleOf(d, t), position: { referencePanel: first, direction: 'within' }, inactive: true });
      }
    }
    if (first) api.getPanel(first)?.api.setActive();
  };
  add('left', { direction: 'left' });
  if (includeRight) add('right', { direction: 'right' });
  add('bottom', { direction: 'below' });
  api.getPanel(CENTER_PANEL_ID)?.api.setActive();
}

/** Размеры областей по умолчанию: левая 240, правая 300, нижняя 170. */
function applyDefaultSizes(api: DockviewApi): void {
  for (const g of api.groups) {
    const region = g.panels.map((p) => regionOf(p.id)).find((r) => r !== null && r !== 'center');
    try {
      if (region === 'left' || region === 'right') g.api.setSize({ width: SIZES[region] });
      else if (region === 'bottom') g.api.setSize({ height: SIZES.bottom });
    } catch {
      /* группа могла быть удалена */
    }
  }
}

/** Область панели по её id (центр — 'center'). */
function regionOf(panelId: string): SideRegion | 'center' | null {
  if (panelId === CENTER_PANEL_ID) return 'center';
  return getDockPanel(panelId)?.region ?? null;
}

export function Dock({ studio, pid, center, mode = 'full' }: DockProps) {
  const { t } = useTranslation();
  const host = useRef<HTMLDivElement>(null);
  const apiRef = useRef<DockviewApi | null>(null);
  const [targets, setTargets] = useState<PortalTarget[]>([]);
  const panels = useDockRegistry((s) => s.panels);
  const collapsed = useUiStore((s) => s.collapsed[studio]);
  const setCollapsed = useUiStore((s) => s.setCollapsed);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const compact = mode === 'compact';

  // Создание dockview (один раз на студию/режим — компонент монтируется с key).
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const api = createDockview(el, {
      className: 'bc-dockview',
      theme: { name: 'blockcode', className: 'bc-dockview-theme' },
      disableFloatingGroups: true,
      createComponent: ({ id }) => {
        const element = document.createElement('div');
        element.className = 'bc-dock-panel';
        const renderer: IContentRenderer = {
          element,
          init: () => setTargets((prev) => (prev.some((p) => p.id === id) ? prev : [...prev, { id, element }])),
          dispose: () => setTargets((prev) => prev.filter((p) => p.id !== id)),
        };
        return renderer;
      },
    });
    apiRef.current = api;

    const known = [CENTER_PANEL_ID, ...Object.keys(useDockRegistry.getState().panels)];
    const saved = compact ? null : loadLayout(studio);
    let restored = false;
    if (saved && isLayoutCompatible(saved, known, CENTER_PANEL_ID)) {
      try {
        api.fromJSON(saved as unknown as Parameters<DockviewApi['fromJSON']>[0]);
        restored = true;
      } catch {
        api.clear();
      }
    }
    if (!restored) {
      // Раскладка по фактическому размеру контейнера, затем явные размеры областей:
      // initialWidth при добавлении относительно корня dockview соблюдает не всегда.
      if (el.clientWidth > 0 && el.clientHeight > 0) api.layout(el.clientWidth, el.clientHeight);
      buildDefault(api, studio, t, !compact);
      applyDefaultSizes(api);
    }

    // Минимальная ширина боковых групп — 200.
    // Ограничения ставятся один раз на группу: повторный setConstraints вызывает новую раскладку,
    // а она — onDidLayoutChange; без этой проверки (особенно со скрытой группой) получался бесконечный цикл.
    const constrained = new WeakMap<object, string>();
    const applyConstraints = () => {
      for (const g of api.groups) {
        const region = g.panels.map((p) => regionOf(p.id)).find((r) => r !== null) ?? null;
        const want = region === 'left' || region === 'right' ? 'w' : region === 'bottom' ? 'h' : '';
        if (!want || constrained.get(g) === want) continue;
        constrained.set(g, want);
        if (want === 'w') g.api.setConstraints({ minimumWidth: MIN_SIDE });
        else g.api.setConstraints({ minimumHeight: MIN_BOTTOM });
      }
    };
    applyConstraints();

    let timer: ReturnType<typeof setTimeout> | null = null;
    const sub = api.onDidLayoutChange(() => {
      applyConstraints();
      if (compact) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => saveLayout(studio, api.toJSON() as unknown as Record<string, unknown>), 400);
    });

    // Двойной щелчок по заголовку группы — свернуть область.
    const onDbl = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.dv-tabs-and-actions-container')) return;
      const group = api.groups.find((g) => g.element.contains(target));
      const region = group?.panels.map((p) => regionOf(p.id)).find((r) => r && r !== 'center');
      if (region && region !== 'center') setCollapsed(studio, region, true);
    };
    el.addEventListener('dblclick', onDbl);

    return () => {
      if (timer) clearTimeout(timer);
      sub.dispose();
      el.removeEventListener('dblclick', onDbl);
      api.dispose();
      apiRef.current = null;
      setTargets([]);
    };
    // t — только для заголовков по умолчанию; пересоздавать док при смене языка не нужно.
    // setCollapsed — сеттер хранилища, ссылка стабильна.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studio, compact]);

  // Сворачивание/восстановление областей.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    for (const g of api.groups) {
      const region = g.panels.map((p) => regionOf(p.id)).find((r) => r && r !== 'center');
      if (!region || region === 'center') continue;
      const hide = !!collapsed?.[region] || (compact && region === 'left' && collapsed?.left !== false);
      if (g.api.isVisible === hide) g.api.setVisible(!hide);
    }
  }, [collapsed, compact, targets.length]);

  // Новые панели, зарегистрированные после создания дока, добавляются в свою область.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    for (const region of ['left', 'right', 'bottom'] as const) {
      if (compact && region === 'right') continue;
      for (const def of panelsFor(studio, region, panels)) {
        if (api.getPanel(def.id)) continue;
        const sibling = api.panels.find((p) => regionOf(p.id) === region);
        api.addPanel({
          id: def.id,
          component: def.id,
          title: titleOf(def, t),
          position: sibling
            ? { referencePanel: sibling.id, direction: 'within' }
            : region === 'bottom'
              ? { referencePanel: CENTER_PANEL_ID, direction: 'below' }
              : { direction: region },
          inactive: true,
        });
      }
    }
  }, [panels, studio, compact, t]);

  // Обновление заголовков при смене языка.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    for (const p of api.panels) {
      if (p.id === CENTER_PANEL_ID) p.api.setTitle(t('dock.center'));
      else {
        const def = getDockPanel(p.id);
        if (def) p.api.setTitle(titleOf(def, t));
      }
    }
  }, [t, targets.length]);

  // События оболочки: показать/скрыть область (Rail, горячие клавиши).
  useEffect(
    () =>
      onBcEvent(BC_EVENTS.toggleRegion, ({ region, panelId }) => {
        if (compact && region === 'right') {
          setOverlayOpen((v) => !v);
          return;
        }
        const api = apiRef.current;
        const isCollapsed = !!useUiStore.getState().collapsed[studio]?.[region] || (compact && region === 'left' && useUiStore.getState().collapsed[studio]?.left !== false);
        if (panelId && api?.getPanel(panelId)) {
          setCollapsed(studio, region, false);
          api.getPanel(panelId)?.api.setActive();
          return;
        }
        setCollapsed(studio, region, !isCollapsed);
      }),
    [studio, compact, setCollapsed],
  );

  const restoreButtons = (['left', 'bottom', 'right'] as const).filter((r) => {
    if (compact && r === 'right') return false;
    if (compact && r === 'left') return collapsed?.left !== false;
    return !!collapsed?.[r];
  });

  const portals = useMemo(
    () =>
      targets.map(({ id, element }) => {
        let content: ReactNode;
        if (id === CENTER_PANEL_ID) content = center;
        else {
          const def = panels[id];
          content = def ? <def.component pid={pid} studio={studio} /> : <EmptyState title={t('dock.missingPanel')} description={id} />;
        }
        return createPortal(<div className="bc-dock-panel__inner">{content}</div>, element, id);
      }),
    [targets, center, panels, pid, studio, t],
  );

  return (
    <div className="bc-dock">
      <div ref={host} className="bc-dock__host" />
      {portals}
      {restoreButtons.length > 0 && (
        <div className="bc-dock__restore" role="toolbar" aria-label={t('dock.restoreToolbar')}>
          {restoreButtons.map((r) => (
            <IconButton
              key={r}
              size="sm"
              icon={r === 'left' ? PanelLeft : r === 'right' ? PanelRight : PanelBottom}
              label={t(`dock.restore.${r}`)}
              onClick={() => setCollapsed(studio, r, false)}
            />
          ))}
        </div>
      )}
      {compact && overlayOpen && <RightOverlay studio={studio} pid={pid} onClose={() => setOverlayOpen(false)} />}
    </div>
  );
}

/** Правая панель поверх содержимого (брейкпоинт compact). */
function RightOverlay({ studio, pid, onClose }: { studio: Projection; pid: string; onClose: () => void }) {
  const { t } = useTranslation();
  const defs = panelsFor(studio, 'right', useDockRegistry.getState().panels);
  const [active, setActive] = useState(defs[0]?.id ?? '');
  useLayer(true, onClose);
  const def = defs.find((d) => d.id === active) ?? defs[0];
  return (
    <aside className="bc-dock__overlay" aria-label={t('dock.rightOverlay')}>
      <div className="bc-dock__overlay-head">
        <Tabs label={t('dock.rightOverlay')} items={defs.map((d) => ({ id: d.id, label: titleOf(d, t) }))} value={def?.id ?? ''} onChange={setActive} />
        <IconButton icon={X} size="sm" label={t('common.close')} onClick={onClose} />
      </div>
      <div className="bc-dock__overlay-body">{def ? <def.component pid={pid} studio={studio} /> : <EmptyState title={t('dock.noPanels')} />}</div>
    </aside>
  );
}
