/**
 * App Builder (маршрут /p/:pid/app; артборды App-UI, App-Backend, App-API, App-DB, App-Preview,
 * App-Export). Модель — GET/PUT /projects/{pid}/app; пустая модель → «Создать из шаблона calc_web»
 * (POST /app/demo, запасной путь — клиентская копия шаблона + PUT). Шесть подразделов (AppSubNav);
 * панели дока: структура раздела слева, свойства справа. Проекция reveal 'app'.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow, FilePlus2, LayoutTemplate, ListTree, Save, SlidersHorizontal } from 'lucide-react';
import { Banner, Button, Chip, EmptyState, SkeletonRows, Tabs } from '../../ds';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { useCommand } from '../../shell/commands';
import { registerDockPanel } from '../../shell/dockRegistry';
import { isApiError } from '../../api/errors';
import { toast } from '../../state/notifications';
import { reveal, selectEntity, useRevealTarget } from '../../upg';
import { activateDockPanels } from '../agents/dockActivate';
import { appApi } from './api';
import { usePT } from './i18n';
import { useAppBuilder, type AppController } from './store';
import type { AppModel, Section } from './types';
import { blankModel, calcWebTemplate, isEmptyModel, normalizeModel, pageOfNode, parseAppUpgId, resolveAppUpg, sameModel, upgIdFor, validateClient } from './model';
import { AppInspectorPanel, AppSidePanel } from './panels';
import { UiCanvas } from './UiDesigner';
import { BackendCanvas } from './BackendDesigner';
import { ApiCanvas } from './ApiDesigner';
import { DbCanvas } from './DbDesigner';
import { ExportPane, PreviewPane } from './PreviewExport';
import '@xyflow/react/dist/style.css';
import './app.css';

registerDockPanel({ id: 'app.side', region: 'left', title: 'appStudio.dock.side', titleKey: true, icon: ListTree, studios: ['app'], component: AppSidePanel, order: -10 });
registerDockPanel({ id: 'app.inspector', region: 'right', title: 'appStudio.dock.inspector', titleKey: true, icon: SlidersHorizontal, studios: ['app'], component: AppInspectorPanel, order: -10 });

const SECTIONS: Section[] = ['ui', 'backend', 'api', 'db', 'preview', 'export'];
let panelsActivated = false;

function errText(e: unknown): string {
  return isApiError(e) ? e.message : e instanceof Error ? e.message : String(e);
}

function waitForElement(selector: string, timeoutMs = 2500): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      const el = document.querySelector<HTMLElement>(selector);
      if (el || Date.now() - started > timeoutMs) resolve(el);
      else setTimeout(tick, 60);
    };
    tick();
  });
}

export default function AppBuilderStudio({ pid }: StudioProps) {
  const pt = usePT();
  const qc = useQueryClient();
  const s = useAppBuilder();
  const { model, saved, section, set } = s;
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (useAppBuilder.getState().pid !== pid) useAppBuilder.getState().reset(pid);
    if (!panelsActivated) {
      panelsActivated = true;
      activateDockPanels([
        ['left', 'app.side', 'appStudio.dock.side'],
        ['right', 'app.inspector', 'appStudio.dock.inspector'],
      ]);
    }
  }, [pid]);
  useEffect(() => () => useAppBuilder.getState().set({ ctl: null }), []);

  const q = useQuery({ queryKey: ['app', pid, 'model'], queryFn: ({ signal }) => appApi.get(pid, signal) });
  useEffect(() => {
    if (!q.data) return;
    const st = useAppBuilder.getState();
    if (st.pid !== pid) return;
    const m = normalizeModel(q.data);
    // не затирать несохранённый черновик повторной загрузкой
    if (st.model && !sameModel(st.model, st.saved)) return;
    set({ model: m, saved: m, page: st.page ?? m.ui.pages[0]?.id ?? null });
  }, [q.data, pid, set]);

  const dirty = !!model && !sameModel(model, saved);

  /* ------------------------------------------------------- валидация */
  const validate = useCallback(async () => {
    try {
      const r = await appApi.validate(pid);
      set({ serverIssues: r.issues });
    } catch (e) {
      toast.err(pt('toast.validateFailed'), { message: errText(e) });
    }
  }, [pid, pt, set]);

  // Черновик — клиентская валидация на лету; сохранённая модель — проверка backend.
  useEffect(() => {
    if (!model || isEmptyModel(model)) return;
    if (dirty) {
      const timer = setTimeout(() => set({ serverIssues: validateClient(model) }), 250);
      return () => clearTimeout(timer);
    }
    void validate();
    return undefined;
  }, [model, dirty, validate, set]);

  /* --------------------------------------------------------- действия */
  const persist = useCallback(
    async (m: AppModel): Promise<boolean> => {
      setSaving(true);
      try {
        const res = normalizeModel(await appApi.put(pid, m));
        const cur = useAppBuilder.getState().model;
        set({ saved: res, model: cur && sameModel(cur, m) ? res : cur });
        qc.setQueryData(['app', pid, 'model'], res);
        return true;
      } catch (e) {
        toast.err(pt('toast.saveFailed'), { message: errText(e) });
        return false;
      } finally {
        setSaving(false);
      }
    },
    [pid, pt, qc, set],
  );

  const ctl: AppController = useMemo(
    () => ({
      save: async () => {
        const m = useAppBuilder.getState().model;
        if (!m) return false;
        const ok = await persist(m);
        if (ok) toast.ok(pt('toast.saved'));
        return ok;
      },
      ensureSaved: async () => {
        const st = useAppBuilder.getState();
        if (!st.model) return false;
        if (sameModel(st.model, st.saved)) return true;
        return persist(st.model);
      },
      createFromTemplate: async () => {
        setCreating(true);
        try {
          let m: AppModel;
          try {
            m = normalizeModel(await appApi.demo(pid));
          } catch (e) {
            // маршрута шаблона нет (старый backend) — собрать модель на клиенте и сохранить
            if (!isApiError(e) || (e.status !== 404 && e.status !== 405)) throw e;
            m = normalizeModel(await appApi.put(pid, calcWebTemplate()));
          }
          set({ model: m, saved: m, page: m.ui.pages[0]?.id ?? null, selectedNode: null, section: 'ui' });
          qc.setQueryData(['app', pid, 'model'], m);
          toast.ok(pt('toast.created'));
        } catch (e) {
          toast.err(pt('toast.saveFailed'), { message: errText(e) });
        } finally {
          setCreating(false);
        }
      },
      createBlank: async () => {
        const m = blankModel(pid);
        set({ model: m, page: m.ui.pages[0].id });
        await persist(m);
      },
      validate,
      revealUpg: (entityId, projection) => reveal(entityId, projection),
    }),
    [persist, pid, pt, qc, set, validate],
  );
  useEffect(() => set({ ctl }), [ctl, set]);

  // Публикация выбора в шину UPG.
  useEffect(() => {
    if (!model) return;
    const target = s.selectedNode ? { section: 'ui' as const, page: pageOfNode(model, s.selectedNode)?.id ?? '', node: s.selectedNode } : null;
    if (target?.page) {
      const id = upgIdFor(pid, target, model);
      if (id) selectEntity(id, 'app');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.selectedNode, pid]);

  /* ----------------------------------------------------------- reveal */
  useRevealTarget('app', {
    canReveal: (id) => (parseAppUpgId(id) ? true : 'reveal.reason.noApp'),
    reveal: async (id) => {
      let m = useAppBuilder.getState().model;
      if (!m) m = normalizeModel(await appApi.get(pid).catch(() => null));
      const target = resolveAppUpg(id, m);
      if (!target) return null;
      if (target.section === 'ui') {
        set({ section: 'ui', page: target.page, selectedNode: target.node, highlight: target.node });
        setTimeout(() => useAppBuilder.getState().set({ highlight: null }), 2000);
        return waitForElement(`[data-testid="ab-el-${CSS.escape(target.node)}"]`);
      }
      if (target.section === 'api') {
        set({ section: 'api', route: target.route });
        return waitForElement(`[data-testid="ab-route-${CSS.escape(target.route)}"]`);
      }
      set({ section: 'db', entity: target.entity, field: null });
      return waitForElement(`[data-testid="ab-tablebox-${CSS.escape(target.entity)}"]`);
    },
  });

  /* ---------------------------------------------------------- команды */
  useCommand({ id: 'app.save', title: pt('header.save'), category: 'App Builder', keybinding: 'Ctrl+S', when: () => !!useAppBuilder.getState().model, run: () => void ctl.save() });
  useCommand({ id: 'app.preview', title: pt('sections.preview'), category: 'App Builder', when: () => !!useAppBuilder.getState().model, run: () => set({ section: 'preview' }) });
  useCommand({ id: 'app.export', title: pt('sections.export'), category: 'App Builder', when: () => !!useAppBuilder.getState().model, run: () => set({ section: 'export' }) });

  /* ---------------------------------------------------------- рендер */
  if (q.isLoading) {
    return (
      <div className="ab-studio ab-pad" data-testid="app-studio">
        <SkeletonRows rows={8} />
      </div>
    );
  }
  if (q.error && !model) {
    return (
      <div className="ab-studio ab-pad" data-testid="app-studio">
        <Banner kind="err" title={pt('empty.failed')} actions={<Button size="sm" onClick={() => void q.refetch()}>{pt('preview.refresh')}</Button>}>
          {errText(q.error)}
        </Banner>
      </div>
    );
  }
  if (!model || isEmptyModel(model)) {
    return (
      <div className="ab-studio" data-testid="app-studio">
        <EmptyState
          icon={AppWindow}
          title={pt('empty.title')}
          description={pt('empty.desc')}
          actions={
            <>
              <Button variant="primary" icon={LayoutTemplate} loading={creating} onClick={() => void ctl.createFromTemplate()} data-testid="ab-create-template">
                {pt('empty.template')}
              </Button>
              <Button icon={FilePlus2} onClick={() => void ctl.createBlank()} data-testid="ab-create-blank">
                {pt('empty.blank')}
              </Button>
            </>
          }
        />
      </div>
    );
  }
  const errors = s.serverIssues.filter((i) => i.level === 'error').length;
  return (
    <div className="ab-studio" data-testid="app-studio">
      <header className="ab-header">
        <input className="ab-header__name" value={model.name} aria-label="name" onChange={(e) => s.update((m) => ({ ...m, name: e.target.value }))} data-testid="ab-app-name" />
        <span className="ab-muted ab-mono ab-nowrap">{pt('header.based', { pid })}</span>
        <span className="ab-muted ab-mono ab-nowrap">{dirty ? pt('header.draft') : pt('header.saved')}</span>
        <span data-testid="ab-issues-chip" data-errors={errors}>
          {s.serverIssues.length ? (
            <Chip dot={errors ? 'err' : 'warn'}>{pt('header.issues', { count: s.serverIssues.length })}</Chip>
          ) : (
            <Chip dot="ok">{pt('header.valid')}</Chip>
          )}
        </span>
        <span className="ab-header__actions">
          <Button size="sm" icon={Save} loading={saving} disabled={!dirty} onClick={() => void ctl.save()} data-testid="ab-save">
            {pt('header.save')}
          </Button>
        </span>
      </header>
      <nav className="ab-subnav" aria-label="App Builder">
        <Tabs<Section> label="App Builder" value={section} onChange={(v) => set({ section: v })} items={SECTIONS.map((id) => ({ id, label: pt(`sections.${id}`) }))} />
      </nav>
      <div className="ab-body" data-section={section}>
        {section === 'ui' && <UiCanvas />}
        {section === 'backend' && <BackendCanvas />}
        {section === 'api' && <ApiCanvas />}
        {section === 'db' && <DbCanvas />}
        {section === 'preview' && <PreviewPane />}
        {section === 'export' && <ExportPane />}
      </div>
    </div>
  );
}
