/**
 * Project Hub (Hub-Main, Hub-States): таблица проектов с поиском и сортировкой, недавние,
 * инспектор проекта, сетка шаблонов, создание/открытие/переименование/дублирование/удаление,
 * импорт и экспорт, восстановление ревизии, первый запуск, пустые состояния и ошибки.
 */
import { useCallback, useEffect, useMemo, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import {
  Calculator,
  Clock,
  Copy,
  Download,
  FolderOpen,
  FolderPlus,
  History,
  LayoutGrid,
  List,
  Pencil,
  RefreshCw,
  SearchX,
  ServerOff,
  Trash2,
  Upload,
  Play,
  LayoutTemplate,
} from 'lucide-react';
import {
  Banner,
  Button,
  Chip,
  ContextMenu,
  EmptyState,
  Input,
  Note,
  OptionCard,
  Progress,
  Select,
  SkeletonRows,
  Table,
  useContextMenu,
  type Column,
  type SortDir,
} from '../../ds';
import { useCreateProject, useProjects, useTemplates } from '../../api/hooks';
import { isApiError } from '../../api/errors';
import type { Project, ProjectSort, ProjectSummary } from '../../api/types';
import { useUiStore } from '../../state/ui';
import { toast } from '../../state/notifications';
import { errorText, useExportProject, useOpenAndGo } from './actions';
import { defaultDir, formatWhen, recentProjects, sortProjects } from './format';
import { CreateProjectDialog, DeleteProjectDialog, DuplicateProjectDialog, RenameProjectDialog } from './dialogs';
import { ProjectInspector } from './ProjectInspector';
import { RecoveryPanel } from './RecoveryPanel';
import { TemplateGrid } from './TemplateGrid';
import { useImportFlow } from './useImportFlow';
import './hub.css';

export { RecoveryPanel } from './RecoveryPanel';
export { useImportFlow } from './useImportFlow';
export { useExportProject, useOpenAndGo, errorText } from './actions';

type HubView = 'all' | 'recent' | 'templates';

/** id шаблона демо-проекта. */
export const DEMO_TEMPLATE = 'calc_engine';

/** Открыть демо: существующий демо-проект или создать новый из шаблона calc_engine. */
export function useOpenDemo() {
  const { t } = useTranslation();
  const create = useCreateProject();
  const openAndGo = useOpenAndGo();
  const mutateAsync = create.mutateAsync;
  const run = useCallback(
    async (existing: ProjectSummary[] | undefined) => {
      const demo = existing?.find((p) => p.template === DEMO_TEMPLATE);
      if (demo) {
        await openAndGo(demo.id, 'blocks', demo.name);
        return;
      }
      try {
        const p = await mutateAsync({ name: 'Python Calculator', template_id: DEMO_TEMPLATE });
        toast.ok(t('hub.create.done', { name: p.name }), { message: p.id });
        await openAndGo(p.id, 'blocks', p.name);
      } catch (e) {
        toast.err(t('hub.create.failed'), { message: errorText(e) });
      }
    },
    [mutateAsync, openAndGo, t],
  );
  return { run, pending: create.isPending };
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

export default function HubPage() {
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.language);
  const [params, setParams] = useSearchParams();
  const [view, setView] = useState<HubView>('all');
  const [search, setSearch] = useState('');
  const query = useDebounced(search.trim(), 200);
  const [sort, setSort] = useState<{ key: ProjectSort; dir: SortDir }>({ key: 'updated', dir: 'desc' });
  const backendSort: ProjectSort = view === 'recent' ? 'opened' : sort.key;
  const projects = useProjects(query, backendSort);
  const allProjects = useProjects('', 'updated');
  const templates = useTemplates();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [createTemplate, setCreateTemplate] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ProjectSummary | null>(null);
  const [duplicating, setDuplicating] = useState<ProjectSummary | null>(null);
  const [deleting, setDeleting] = useState<ProjectSummary | null>(null);
  const [recoverPid, setRecoverPid] = useState<string | null>(null);
  // Инспектор открывается при выборе проекта, а не занимает место постоянно.
  const [inspectorHidden, setInspectorHidden] = useState(true);
  const [dragOver, setDragOver] = useState(false);
  const ctx = useContextMenu();
  const openAndGo = useOpenAndGo();
  const exportProject = useExportProject();
  const demo = useOpenDemo();

  const onImported = useCallback((p: Project) => {
    setSelectedId(p.id);
    setView('all');
  }, []);
  const importFlow = useImportFlow(onImported);

  // Переход из онбординга: /?create=1[&template=…], /?import=1.
  useEffect(() => {
    if (params.get('create')) {
      setCreateTemplate(params.get('template'));
      setCreateOpen(true);
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const rows = useMemo(() => {
    const list = projects.data ?? [];
    if (view === 'recent') return recentProjects(list, 20);
    return sortProjects(list, sort.key, sort.dir);
  }, [projects.data, view, sort]);

  const total = allProjects.data?.length ?? projects.data?.length ?? 0;
  const lastProject = useMemo(() => recentProjects(allProjects.data ?? [], 1)[0] ?? sortProjects(allProjects.data ?? [], 'updated', 'desc')[0] ?? null, [allProjects.data]);
  const recentCount = useMemo(() => recentProjects(allProjects.data ?? [], 20).length, [allProjects.data]);
  const selected = rows.find((r) => r.id === selectedId) ?? (selectedId ? null : rows[0] ?? null);
  const templateName = useCallback((id: string) => templates.data?.find((x) => x.id === id)?.name ?? id, [templates.data]);

  const openCreate = (tpl: string | null = null) => {
    setCreateTemplate(tpl);
    setCreateOpen(true);
  };

  const onSort = (key: string) => {
    const k = key as ProjectSort;
    setSort((s) => (s.key === k ? { key: k, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key: k, dir: defaultDir(k) }));
  };

  const columns: Column<ProjectSummary>[] = [
    {
      key: 'name',
      header: t('hub.table.project'),
      sortable: view !== 'recent',
      render: (p) => (
        <span className="bc-hub-cell-name">
          <span className="bc-hub-cell-name__title">
            <span className="bc-ellipsis">{p.name}</span>
            {p.demo && <Chip dot="acc">{t('hub.demo')}</Chip>}
          </span>
          <span className="bc-faint bc-mono bc-ellipsis">
            {p.id} · {t('hub.templates.files', { count: p.file_count })}
          </span>
        </span>
      ),
    },
    { key: 'template', header: t('hub.table.template'), render: (p) => <span className="bc-ellipsis">{templateName(p.template)}</span> },
    { key: 'version', header: t('hub.table.version'), width: 90, render: (p) => <span className="bc-mono">{p.version}</span> },
    { key: 'revision', header: t('hub.table.revision'), width: 90, align: 'right', render: (p) => <span className="bc-mono">#{p.revision}</span> },
    view === 'recent'
      ? { key: 'opened', header: t('hub.table.opened'), width: 160, render: (p) => formatWhen(p.opened_at, lang, t) }
      : { key: 'updated', header: t('hub.table.updated'), width: 160, sortable: true, render: (p) => formatWhen(p.updated_at, lang, t) },
  ];

  const offline = projects.error && isApiError(projects.error) && projects.error.isUnavailable;
  const firstRun = !projects.isLoading && !projects.error && total === 0 && !query && allProjects.isSuccess;

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void importFlow.importFile(f);
  };

  const ctxTarget = rows.find((r) => r.id === ctx.state?.target) ?? null;

  const content = () => {
    if (projects.isLoading) return <SkeletonRows rows={6} height={32} />;
    if (projects.error) {
      return (
        <EmptyState
          icon={offline ? ServerOff : RefreshCw}
          title={offline ? t('hub.errors.offlineTitle') : t('hub.errors.loadTitle')}
          description={offline ? t('hub.errors.offlineDesc') : errorText(projects.error)}
          actions={<Button icon={RefreshCw} onClick={() => void projects.refetch()}>{t('common.retry')}</Button>}
        />
      );
    }
    if (firstRun) {
      return (
        <div className="bc-hub-welcome" data-testid="hub-first-run">
          <h2 className="bc-hub-welcome__title">{t('hub.firstRun.title')}</h2>
          <p className="bc-muted">{t('hub.firstRun.desc')}</p>
          <div className="bc-hub-welcome__options">
            <OptionCard icon={Calculator} title={t('hub.firstRun.demo')} description={t('hub.firstRun.demoDesc')} disabled={demo.pending} onClick={() => void demo.run(allProjects.data)} data-testid="hub-open-demo" />
            <OptionCard icon={FolderPlus} title={t('hub.actions.new')} description={t('hub.firstRun.newDesc')} onClick={() => openCreate()} />
            <OptionCard icon={Upload} title={t('hub.actions.import')} description={t('hub.firstRun.importDesc')} onClick={importFlow.pick} />
          </div>
          <Note>{t('hub.firstRun.aiNote')}</Note>
          <h3 className="bc-hub-welcome__sub">{t('hub.home.examples')}</h3>
          <TemplateGrid onPick={(id) => openCreate(id)} limit={4} />
        </div>
      );
    }
    if (rows.length === 0) {
      if (query) {
        return (
          <EmptyState
            icon={SearchX}
            title={t('hub.empty.searchTitle', { query })}
            description={t('hub.empty.searchDesc')}
            actions={<Button onClick={() => setSearch('')}>{t('hub.empty.clear')}</Button>}
          />
        );
      }
      if (view === 'recent') return <EmptyState icon={Clock} title={t('hub.empty.recentTitle')} description={t('hub.empty.recentDesc')} />;
      return (
        <EmptyState
          icon={FolderOpen}
          title={t('hub.empty.libraryTitle')}
          description={t('hub.empty.libraryDesc')}
          actions={
            <>
              <Button variant="primary" icon={FolderPlus} onClick={() => openCreate()}>{t('hub.actions.new')}</Button>
              <Button icon={Upload} onClick={importFlow.pick}>{t('hub.actions.import')}</Button>
            </>
          }
        />
      );
    }
    return (
      <Table
        label={t('hub.table.label')}
        columns={columns}
        rows={rows}
        rowKey={(p) => p.id}
        selectedKey={selected?.id ?? null}
        onSelect={(p) => {
          setSelectedId(p.id);
          setInspectorHidden(false);
        }}
        onActivate={(p) => void openAndGo(p.id, 'blocks', p.name)}
        sort={view === 'recent' ? null : sort}
        onSort={onSort}
        onRowContextMenu={(p, e) => {
          setSelectedId(p.id);
          ctx.openAt(e, p.id);
        }}
      />
    );
  };

  return (
    <div
      className="bc-hub"
      data-drag={dragOver || undefined}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragOver(false);
      }}
      onDrop={onDrop}
    >
      <nav className="bc-hub-side" aria-label={t('hub.nav.label')}>
        <Button variant="primary" icon={FolderPlus} onClick={() => openCreate()} data-testid="hub-new">
          {t('hub.actions.new')}
        </Button>
        <div className="bc-hub-side__group">
          {(
            [
              ['all', List, t('hub.nav.all'), total],
              ['recent', Clock, t('hub.nav.recent'), recentCount],
              ['templates', LayoutGrid, t('hub.nav.templates'), templates.data?.length ?? 0],
            ] as const
          ).map(([id, IconCmp, label, count]) => (
            <button key={id} type="button" className="bc-hub-side__item" aria-current={view === id ? 'page' : undefined} onClick={() => setView(id)}>
              <IconCmp size={14} aria-hidden="true" />
              <span className="bc-ellipsis">{label}</span>
              <span className="bc-hub-side__count bc-mono">{count}</span>
            </button>
          ))}
        </div>
        <div className="bc-label bc-hub-side__caption">{t('hub.nav.actions')}</div>
        <div className="bc-hub-side__group">
          <button type="button" className="bc-hub-side__item" onClick={importFlow.pick}>
            <Upload size={14} aria-hidden="true" />
            <span>{t('hub.actions.importLong')}</span>
          </button>
          <button
            type="button"
            className="bc-hub-side__item"
            aria-disabled={!selected || undefined}
            title={!selected ? t('hub.nav.selectFirst') : undefined}
            onClick={() => selected && void exportProject(selected.id)}
          >
            <Download size={14} aria-hidden="true" />
            <span>{t('hub.actions.exportLong')}</span>
          </button>
          <button
            type="button"
            className="bc-hub-side__item"
            aria-disabled={!selected || undefined}
            title={!selected ? t('hub.nav.selectFirst') : undefined}
            onClick={() => selected && setRecoverPid(selected.id)}
          >
            <History size={14} aria-hidden="true" />
            <span>{t('hub.actions.recoverLong')}</span>
          </button>
        </div>
      </nav>

      <section className="bc-hub-main" aria-labelledby="bc-hub-title">
        <header className="bc-hub-main__head">
          <h1 id="bc-hub-title" className="bc-hub-main__title">
            {view === 'recent' ? t('hub.nav.recent') : view === 'templates' ? t('hub.nav.templates') : t('hub.nav.all')}
            <span className="bc-faint bc-mono">{view === 'templates' ? templates.data?.length ?? 0 : view === 'recent' ? recentCount : total}</span>
          </h1>
          {view !== 'templates' && (
            <div className="bc-hub-main__tools">
              <Input
                search
                sans
                size="sm"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('hub.search')}
                aria-label={t('hub.search')}
                data-testid="hub-search"
              />
              {view === 'all' && (
                <div className="bc-hub-main__sort">
                  <Select<ProjectSort>
                    aria-label={t('hub.sort.label')}
                    value={sort.key}
                    onChange={(k) => setSort({ key: k, dir: defaultDir(k) })}
                    options={[
                      { value: 'updated', label: t('hub.sort.updated') },
                      { value: 'name', label: t('hub.sort.name') },
                      { value: 'created', label: t('hub.sort.created') },
                      { value: 'opened', label: t('hub.sort.opened') },
                    ]}
                  />
                </div>
              )}
            </div>
          )}
        </header>

        {importFlow.progress && (
          <div className="bc-hub-import" data-testid="import-progress">
            <Progress value={importFlow.progress.fraction < 1 ? importFlow.progress.fraction : undefined} label={t('hub.import.progress', { file: importFlow.progress.file })} />
            <span className="bc-faint">{t('hub.import.background')}</span>
          </div>
        )}
        {dragOver && <Banner kind="info" icon={Upload} title={t('hub.import.drop')} />}

        {view === 'templates' ? (
          <TemplateGrid onPick={(id) => openCreate(id)} />
        ) : (
          <>
            {view === 'all' && !firstRun && !query && lastProject && (
              <div className="bc-hub-home" data-testid="hub-home">
                <button type="button" className="bc-hub-home__card is-main" onClick={() => void openAndGo(lastProject.id, 'blocks', lastProject.name)} data-testid="hub-continue">
                  <Play size={18} aria-hidden />
                  <span className="bc-hub-home__title">{t('hub.home.continue')}</span>
                  <span className="bc-hub-home__desc">{t('hub.home.continueHint', { name: lastProject.name })}</span>
                </button>
                <button type="button" className="bc-hub-home__card" onClick={() => openCreate()}>
                  <FolderPlus size={18} aria-hidden />
                  <span className="bc-hub-home__title">{t('hub.actions.new')}</span>
                  <span className="bc-hub-home__desc">{t('hub.home.newDesc')}</span>
                </button>
                <button type="button" className="bc-hub-home__card" onClick={() => setView('templates')}>
                  <LayoutTemplate size={18} aria-hidden />
                  <span className="bc-hub-home__title">{t('hub.home.examples')}</span>
                  <span className="bc-hub-home__desc">{t('hub.home.examplesDesc')}</span>
                </button>
              </div>
            )}
            <div className="bc-hub-table">{content()}</div>
          </>
        )}
      </section>

      {!inspectorHidden && view !== 'templates' && !firstRun && (
        <ProjectInspector
          project={selected}
          templateName={templateName}
          onOpen={(studio) => selected && void openAndGo(selected.id, studio, selected.name)}
          onRename={() => setRenaming(selected)}
          onDuplicate={() => setDuplicating(selected)}
          onExport={() => selected && void exportProject(selected.id)}
          onRecover={() => selected && setRecoverPid(selected.id)}
          onDelete={() => setDeleting(selected)}
          onClose={() => setInspectorHidden(true)}
        />
      )}

      <ContextMenu
        state={ctx.state}
        onClose={ctx.close}
        label={t('hub.table.menu')}
        items={
          ctxTarget
            ? [
                { id: 'open', label: t('hub.actions.open'), icon: FolderOpen, onSelect: () => void openAndGo(ctxTarget.id, 'blocks', ctxTarget.name) },
                { id: 'rename', label: t('hub.actions.rename'), icon: Pencil, onSelect: () => setRenaming(ctxTarget) },
                { id: 'dup', label: t('hub.actions.duplicate'), icon: Copy, onSelect: () => setDuplicating(ctxTarget) },
                { id: 'export', label: t('hub.actions.export'), icon: Download, onSelect: () => void exportProject(ctxTarget.id) },
                { id: 'recover', label: t('hub.actions.recover'), icon: History, onSelect: () => setRecoverPid(ctxTarget.id) },
                { id: 'sep', separator: true },
                { id: 'delete', label: t('hub.actions.delete'), icon: Trash2, danger: true, onSelect: () => setDeleting(ctxTarget) },
              ]
            : []
        }
      />

      <CreateProjectDialog
        open={createOpen}
        initialTemplate={createTemplate}
        onClose={() => setCreateOpen(false)}
        onCreated={(p) => {
          setCreateOpen(false);
          void openAndGo(p.id, p.template === DEMO_TEMPLATE ? 'blocks' : 'code', p.name);
        }}
      />
      <RenameProjectDialog project={renaming} onClose={() => setRenaming(null)} />
      <DuplicateProjectDialog
        project={duplicating}
        onClose={() => setDuplicating(null)}
        onDone={(p) => {
          setDuplicating(null);
          setSelectedId(p.id);
        }}
      />
      <DeleteProjectDialog
        project={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          setSelectedId(null);
        }}
      />
      <RecoveryPanel pid={recoverPid} open={!!recoverPid} onClose={() => setRecoverPid(null)} />
      {importFlow.element}
    </div>
  );
}
