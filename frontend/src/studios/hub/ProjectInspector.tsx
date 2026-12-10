/** Инспектор проекта: метаданные, ревизия, сводка UPG (если граф построен), действия. */
import { useTranslation } from 'react-i18next';
import { Blocks, Code, Copy, Download, History, Map as MapIcon, Network, Pencil, Trash2, X } from 'lucide-react';
import { Banner, Button, Chip, EmptyState, IconButton, SkeletonRows } from '../../ds';
import type { ProjectSummary } from '../../api/types';
import { summarizeGraph, useAnalyzeProject, useProjectGraph } from '../../upg/graph';
import { useUiStore } from '../../state/ui';
import { errorText } from './actions';
import { formatFull } from './format';

export interface ProjectInspectorProps {
  project: ProjectSummary | null;
  templateName: (id: string) => string;
  onOpen: (studio: 'blocks' | 'code' | 'map') => void;
  onRename: () => void;
  onDuplicate: () => void;
  onExport: () => void;
  onRecover: () => void;
  onDelete: () => void;
  onClose?: () => void;
}

function UpgSummary({ pid }: { pid: string }) {
  const { t } = useTranslation();
  const graph = useProjectGraph(pid);
  const analyze = useAnalyzeProject(pid);
  if (graph.isLoading) return <SkeletonRows rows={2} />;
  if (graph.error) {
    return (
      <Banner kind="warn" title={t('hub.inspector.upgFailed')}>
        {errorText(graph.error)}
      </Banner>
    );
  }
  const s = summarizeGraph(graph.data);
  if (!s) {
    return (
      <div className="bc-hub-upg">
        <span className="bc-faint">{t('hub.inspector.upgNone')}</span>
        <Button size="sm" icon={Network} loading={analyze.isPending} onClick={() => analyze.mutate()}>
          {t('hub.inspector.upgBuild')}
        </Button>
        {analyze.error && <span className="bc-field__error">{errorText(analyze.error)}</span>}
      </div>
    );
  }
  return (
    <div className="bc-hub-upg" data-testid="upg-summary">
      <span className="bc-mono">
        {t('hub.inspector.upgSummary', { files: s.files, classes: s.classes, functions: s.functions, edges: s.edges })}
      </span>
      {s.stale > 0 && <Chip dot="warn">{t('hub.inspector.upgStale', { count: s.stale })}</Chip>}
      {s.aiInferred > 0 && <Chip ai>{t('hub.inspector.upgAi', { count: s.aiInferred })}</Chip>}
    </div>
  );
}

export function ProjectInspector({ project, templateName, onOpen, onRename, onDuplicate, onExport, onRecover, onDelete, onClose }: ProjectInspectorProps) {
  const { t } = useTranslation();
  const lang = useUiStore((s) => s.language);
  if (!project) {
    return (
      <aside className="bc-hub-inspector" aria-label={t('hub.inspector.title')}>
        <EmptyState title={t('hub.inspector.emptyTitle')} description={t('hub.inspector.emptyDesc')} />
      </aside>
    );
  }
  const rows: [string, string][] = [
    [t('hub.inspector.id'), project.id],
    [t('hub.inspector.template'), templateName(project.template)],
    [t('hub.inspector.version'), project.version],
    [t('hub.inspector.revision'), `#${project.revision}`],
    [t('hub.inspector.files'), String(project.file_count)],
    [t('hub.inspector.created'), formatFull(project.created_at, lang)],
    [t('hub.inspector.updated'), formatFull(project.updated_at, lang)],
    [t('hub.inspector.opened'), project.opened_at ? formatFull(project.opened_at, lang) : t('hub.inspector.neverOpened')],
  ];
  return (
    <aside className="bc-hub-inspector" aria-label={t('hub.inspector.title')} data-testid="project-inspector">
      <div className="bc-hub-inspector__head">
        <div className="bc-label">{t('hub.inspector.title')}</div>
        {onClose && <IconButton icon={X} size="sm" label={t('common.close')} onClick={onClose} />}
      </div>
      <h2 className="bc-hub-inspector__name">{project.name}</h2>
      {project.demo && <Chip dot="acc">{t('hub.demo')}</Chip>}
      {project.description && <p className="bc-muted bc-hub-inspector__desc">{project.description}</p>}

      <section className="bc-hub-inspector__section">
        <div className="bc-label">UPG</div>
        <UpgSummary pid={project.id} />
      </section>

      <dl className="bc-hub-meta">
        {rows.map(([k, v]) => (
          <div key={k} className="bc-hub-meta__row">
            <dt>{k}</dt>
            <dd className={k === t('hub.inspector.id') ? 'bc-mono' : undefined}>{v}</dd>
          </div>
        ))}
      </dl>

      <div className="bc-hub-inspector__actions">
        <Button variant="primary" icon={Blocks} onClick={() => onOpen('blocks')} data-testid="open-blocks">
          {t('hub.actions.openBlocks')}
        </Button>
        <div className="bc-hub-inspector__row">
          <Button icon={Code} onClick={() => onOpen('code')}>{t('studio.code')}</Button>
          <Button icon={MapIcon} onClick={() => onOpen('map')}>{t('studio.map')}</Button>
        </div>
        <div className="bc-hub-inspector__row">
          <Button variant="ghost" icon={Pencil} onClick={onRename}>{t('hub.actions.rename')}</Button>
          <Button variant="ghost" icon={Copy} onClick={onDuplicate}>{t('hub.actions.duplicate')}</Button>
        </div>
        <div className="bc-hub-inspector__row">
          <Button variant="ghost" icon={Download} onClick={onExport}>{t('hub.actions.export')}</Button>
          <Button variant="ghost" icon={History} onClick={onRecover}>{t('hub.actions.recover')}</Button>
        </div>
        <Button variant="ghost" icon={Trash2} onClick={onDelete} className="bc-hub-danger">
          {t('hub.actions.delete')}
        </Button>
      </div>
    </aside>
  );
}
