/**
 * Панели дока, которые даёт фундамент: дерево проекта, инспектор сущности UPG и
 * нижние вкладки. Нижние вкладки исполнения — честные заглушки до подключения студий;
 * студия «Исполнение» заменит их, зарегистрировав панели с теми же id.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { File, FileCode, Folder, ListTree, RefreshCw, ScrollText, Search, SquareTerminal, TriangleExclamationPoint, Variable, Activity, FileText } from 'lucide-react';
import { useFiles } from '../api/hooks';
import { isApiError } from '../api/errors';
import type { Diagnostic, FileMeta } from '../api/types';
import { AiBadge, Banner, Button, Chip, EmptyState, Input, SkeletonRows, StatusDot, Tree, type TreeNode } from '../ds';
import { useProjectStore } from '../state/project';
import { useNotifications } from '../state/notifications';
import { breadcrumb, findNode, useAnalyzeProject, useProjectGraph, useSelection, useRevealItems } from '../upg';
import { registerBottomTab, registerDockPanel, type DockPanelProps } from './dockRegistry';

/* ------------------------------------------------------- дерево проекта */

interface DirNode {
  name: string;
  path: string;
  dirs: Map<string, DirNode>;
  files: FileMeta[];
}

export function buildFileTree(files: FileMeta[]): TreeNode[] {
  const root: DirNode = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      const path = parts.slice(0, i + 1).join('/');
      let next = cur.dirs.get(name);
      if (!next) {
        next = { name, path, dirs: new Map(), files: [] };
        cur.dirs.set(name, next);
      }
      cur = next;
    }
    cur.files.push(f);
  }
  const toNodes = (d: DirNode): TreeNode[] => [
    ...[...d.dirs.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((sub) => ({ id: `dir:${sub.path}`, label: sub.name, icon: Folder, children: toNodes(sub) })),
    ...d.files
      .sort((a, b) => a.path.localeCompare(b.path))
      .map((f) => ({ id: f.path, label: f.path.split('/').pop() ?? f.path, icon: f.language === 'python' ? FileCode : File })),
  ];
  return toNodes(root);
}

function ProjectTreePanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const files = useFiles(pid);
  const [filter, setFilter] = useState('');
  const activeFile = useProjectStore((s) => s.activeFile);
  const openFile = useProjectStore((s) => s.openFile);
  const list = useMemo(() => files.data ?? [], [files.data]);
  const nodes = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return buildFileTree(q ? list.filter((f) => f.path.toLowerCase().includes(q)) : list);
  }, [list, filter]);
  const expanded = useMemo(() => nodes.filter((n) => n.children).map((n) => n.id), [nodes]);

  if (files.isLoading) return <SkeletonRows rows={8} height={16} />;
  if (files.error) {
    return (
      <div style={{ padding: 8 }}>
        <Banner kind="err" title={t('panels.tree.error')} actions={<Button size="sm" icon={RefreshCw} onClick={() => void files.refetch()}>{t('common.retry')}</Button>}>
          {isApiError(files.error) ? files.error.message : ''}
        </Banner>
      </div>
    );
  }
  if (list.length === 0) return <EmptyState icon={Folder} title={t('panels.tree.empty')} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ padding: 6 }}>
        <Input size="sm" search sans placeholder={t('panels.tree.filter')} aria-label={t('panels.tree.filter')} value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      <Tree
        key={filter ? 'f' : 'all'}
        label={t('panels.tree.title')}
        nodes={nodes}
        defaultExpanded={filter ? collectDirs(nodes) : expanded}
        selectedId={activeFile}
        onActivate={(id) => {
          const meta = list.find((f) => f.path === id);
          if (meta) openFile(meta.path, { baseVersion: meta.version, preview: false });
        }}
        onSelect={(id) => {
          const meta = list.find((f) => f.path === id);
          if (meta) openFile(meta.path, { baseVersion: meta.version, preview: true });
        }}
      />
    </div>
  );
}

function collectDirs(nodes: TreeNode[]): string[] {
  const out: string[] = [];
  const walk = (ns: TreeNode[]) => ns.forEach((n) => {
    if (n.children) {
      out.push(n.id);
      walk(n.children);
    }
  });
  walk(nodes);
  return out;
}

/* ------------------------------------------------------ инспектор UPG */

function InspectorPanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const sel = useSelection();
  const graphQ = useProjectGraph(pid);
  const graph = graphQ.data?.graph ?? null;
  const node = sel ? findNode(graph, sel.entityId) : null;
  const items = useRevealItems(sel?.entityId ?? '', graph, pid);

  if (!sel) return <EmptyState icon={ListTree} title={t('panels.inspector.emptyTitle')} description={t('panels.inspector.emptyDesc')} />;
  const aiOrigin = node?.attrs?.ai_inferred === true || node?.attrs?.origin_ai === true;
  return (
    <div style={{ padding: 10, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div className="bc-label">{t('panels.inspector.entity')}</div>
      <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong className="bc-mono" style={{ overflowWrap: 'anywhere' }}>{node?.name ?? sel.entityId}</strong>
        {node && <Chip>{node.kind}</Chip>}
        {aiOrigin && <AiBadge />}
      </div>
      {node && (
        <div className="bc-mono bc-faint" style={{ fontSize: 11, overflowWrap: 'anywhere' }}>
          {breadcrumb(node).join(' › ')}
        </div>
      )}
      {node?.file && (
        <div className="bc-mono bc-muted" style={{ fontSize: 12 }}>
          {node.file}
          {node.range ? `:${node.range.line}${node.range.end_line ? `–${node.range.end_line}` : ''}` : ''}
        </div>
      )}
      {node && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <StatusDot status={node.confidence === 'confirmed' ? 'ok' : 'warn'}>{t(`panels.inspector.confidence.${node.confidence}`)}</StatusDot>
          <span className="bc-faint">{t('panels.inspector.origin')}: {node.origin}</span>
        </div>
      )}
      {!node && graphQ.data === null && <Banner kind="info">{t('panels.inspector.noGraph')}</Banner>}
      <div className="bc-label">{t('reveal.showIn')}</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {items.map((it) =>
          'onSelect' in it ? (
            <Button
              key={it.id}
              size="sm"
              variant="ghost"
              icon={it.icon}
              style={{ justifyContent: 'flex-start' }}
              disabledReason={it.disabled ? it.reason ?? t('common.unavailable') : undefined}
              onClick={it.onSelect}
            >
              {it.label}
            </Button>
          ) : null,
        )}
      </div>
    </div>
  );
}

/* ---------------------------------------------------- нижние вкладки */

function ConsolePanel() {
  const { t } = useTranslation();
  return <EmptyState icon={SquareTerminal} title={t('panels.console.title')} description={t('panels.console.desc')} />;
}

function OutputPanel() {
  const { t } = useTranslation();
  return <EmptyState icon={FileText} title={t('panels.output.title')} description={t('panels.output.desc')} />;
}

function TracePanel() {
  const { t } = useTranslation();
  return <EmptyState icon={Activity} title={t('panels.trace.title')} description={t('panels.trace.desc')} />;
}

function VariablesPanel() {
  const { t } = useTranslation();
  return <EmptyState icon={Variable} title={t('panels.variables.title')} description={t('panels.variables.desc')} />;
}

/** Problems: реальный анализ проекта (POST /projects/{pid}/analyze) и список диагностик. */
function ProblemsPanel({ pid }: DockPanelProps) {
  const { t } = useTranslation();
  const analyze = useAnalyzeProject(pid);
  const setProblems = useProjectStore((s) => s.setProblems);
  const openFile = useProjectStore((s) => s.openFile);
  const diags: Diagnostic[] = analyze.data?.diagnostics ?? [];
  const run = () =>
    analyze.mutate(undefined, {
      onSuccess: (r) =>
        setProblems({
          errors: r.diagnostics.filter((d) => d.severity === 'error').length,
          warnings: r.diagnostics.filter((d) => d.severity === 'warning').length,
        }),
    });
  const header = (
    <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 8px', borderBottom: '1px solid var(--line)' }}>
      <Button size="sm" icon={Search} loading={analyze.isPending} onClick={run}>
        {t('panels.problems.analyze')}
      </Button>
      {analyze.data && <span className="bc-faint">{t('panels.problems.count', { count: diags.length })}</span>}
    </div>
  );
  if (analyze.error) {
    return (
      <div>
        {header}
        <div style={{ padding: 8 }}>
          <Banner kind="err" title={t('panels.problems.failed')}>{isApiError(analyze.error) ? analyze.error.message : ''}</Banner>
        </div>
      </div>
    );
  }
  if (!analyze.data) {
    return (
      <div>
        {header}
        <EmptyState icon={TriangleExclamationPoint} title={t('panels.problems.notRun')} description={t('panels.problems.notRunDesc')} />
      </div>
    );
  }
  return (
    <div>
      {header}
      {diags.length === 0 ? (
        <EmptyState title={t('panels.problems.none')} />
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 4 }}>
          {diags.map((d, i) => (
            <li key={`${d.file}:${d.line}:${i}`}>
              <button
                type="button"
                className="bc-menu__item"
                onClick={() => openFile(d.file)}
                style={{ alignItems: 'flex-start' }}
              >
                <StatusDot status={d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : 'acc'}>
                  <span className="bc-mono">{d.file}:{d.line}</span>
                </StatusDot>
                <span style={{ whiteSpace: 'normal' }}>{d.message}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Logs: журнал уведомлений этой сессии (без кода, промптов и ключей). */
function LogsPanel() {
  const { t } = useTranslation();
  const items = useNotifications((s) => s.inbox);
  if (items.length === 0) return <EmptyState icon={ScrollText} title={t('panels.logs.empty')} />;
  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 6, fontSize: 12 }} className="bc-mono">
      {items.map((i) => (
        <li key={i.id} style={{ display: 'flex', gap: 8, padding: '2px 0' }}>
          <span className="bc-faint">{new Date(i.at).toLocaleTimeString()}</span>
          <StatusDot status={i.kind === 'err' ? 'err' : i.kind === 'warn' ? 'warn' : i.kind === 'ok' ? 'ok' : 'acc'}>{i.title}</StatusDot>
          {i.detail && <span className="bc-faint">{i.detail}</span>}
        </li>
      ))}
    </ul>
  );
}

let registered = false;

/** Регистрация панелей фундамента (один раз при старте). */
export function registerFoundationPanels(): void {
  if (registered) return;
  registered = true;
  registerDockPanel({ id: 'project', region: 'left', title: 'panels.tree.title', titleKey: true, icon: Folder, studios: 'all', component: ProjectTreePanel, order: 0 });
  registerDockPanel({ id: 'inspector', region: 'right', title: 'panels.inspector.title', titleKey: true, icon: ListTree, studios: 'all', component: InspectorPanel, order: 0 });
  registerBottomTab({ id: 'console', title: 'panels.console.tab', titleKey: true, icon: SquareTerminal, component: ConsolePanel, order: 0 });
  registerBottomTab({ id: 'output', title: 'panels.output.tab', titleKey: true, component: OutputPanel, order: 10 });
  registerBottomTab({ id: 'problems', title: 'panels.problems.tab', titleKey: true, component: ProblemsPanel, order: 20 });
  registerBottomTab({ id: 'trace', title: 'panels.trace.tab', titleKey: true, component: TracePanel, order: 30 });
  registerBottomTab({ id: 'variables', title: 'panels.variables.tab', titleKey: true, component: VariablesPanel, order: 40 });
  registerBottomTab({ id: 'logs', title: 'panels.logs.tab', titleKey: true, component: LogsPanel, order: 50 });
}
