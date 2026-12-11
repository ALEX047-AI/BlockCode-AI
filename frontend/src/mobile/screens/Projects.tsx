/**
 * Mob-1 / Mob-5: список проектов, обзор проекта, создание проекта из шаблона (один экран).
 */
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, AppWindow, Blocks, Bot, Code, File, FileCode, FolderOpen, Map as MapIcon, Plus, Settings, Sparkles } from 'lucide-react';
import { Banner, Button, ContextMenu, EmptyState, IconButton, Input, SkeletonRows, StatusDot, type MenuEntry } from '../../ds';
import { useCreateProject, useFiles, useOpenProject, useProject, useProjects, useTemplates } from '../../api/hooks';
import { isApiError, problemsOf } from '../../api/errors';
import type { RunStatus } from '../../api/types';
import { formatWhen, templateText } from '../../studios/hub/format';
import { toast } from '../../state/notifications';
import { useChangesets, useRuns } from '../data';
import { useMt } from '../i18n';
import { AppBar, BottomActions, ListRow, SectionTitle, errText } from '../ui';
import { UserMenu } from '../../account/UserMenu';

export default function ProjectsScreen() {
  const [params] = useSearchParams();
  const p = params.get('p');
  if (params.get('new')) return <CreateProject />;
  if (p) return <ProjectOverview pid={p} />;
  return <ProjectList />;
}

type T = (key: string, opts: Record<string, unknown>) => string;

function ProjectList() {
  const mt = useMt();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const projects = useProjects(query);
  const [menu, setMenu] = useState<{ x: number; y: number; target: string } | null>(null);
  const list = projects.data ?? [];
  const go = (pid: string, studio: string) => navigate(`/p/${encodeURIComponent(pid)}/${studio}`);
  const menuItems: MenuEntry[] = menu
    ? [
        { id: 'overview', label: mt('projects.overview'), icon: FolderOpen, onSelect: () => navigate(`/?p=${encodeURIComponent(menu.target)}`) },
        { id: 'code', label: mt('studio.code'), icon: Code, onSelect: () => go(menu.target, 'code') },
        { id: 'map', label: mt('studio.map'), icon: MapIcon, onSelect: () => go(menu.target, 'map') },
        { id: 'exec', label: mt('studio.exec'), icon: Activity, onSelect: () => go(menu.target, 'exec') },
      ]
    : [];
  return (
    <div className="bc-m-screen">
      <AppBar
        title={mt('projects.title')}
        actions={
          <>
            <IconButton icon={Settings} label={mt('projects.settings')} onClick={() => navigate('/settings')} className="bc-m-touch" tooltip={false} />
            <UserMenu compact />
          </>
        }
      />
      <div className="bc-m-scroll" data-m-scroll>
        <div className="bc-m-pad">
          <Input search sans placeholder={mt('projects.search')} aria-label={mt('projects.search')} value={query} onChange={(e) => setQuery(e.target.value)} className="bc-m-input" />
        </div>
        {projects.isLoading && <div className="bc-m-pad"><SkeletonRows rows={5} height={36} /></div>}
        {projects.error && (
          <div className="bc-m-pad">
            <Banner kind="err" title={mt('projects.loadFailed')} actions={<Button size="sm" onClick={() => void projects.refetch()}>{mt('common.retry')}</Button>}>
              {errText(projects.error)}
            </Banner>
          </div>
        )}
        {!projects.isLoading && !projects.error && list.length === 0 && (
          <EmptyState icon={FolderOpen} title={query ? mt('projects.nothingFound') : mt('projects.empty')} description={query ? undefined : mt('projects.emptyDesc')} />
        )}
        <div role="list" data-testid="m-project-list">
          {list.map((s) => (
            <ListRow
              key={s.id}
              role="listitem"
              data-testid={`m-project-${s.id}`}
              icon={FolderOpen}
              title={s.name}
              subtitle={`${s.id} · ${formatWhen(s.updated_at, i18n.language, t as unknown as T)}`}
              trailing={s.demo ? <span className="bc-faint">{mt('projects.demo')}</span> : <span className="bc-faint">{mt('projects.files', { count: s.file_count })}</span>}
              chevron
              onTap={() => navigate(`/?p=${encodeURIComponent(s.id)}`)}
              onLongPress={(pos) => setMenu({ ...pos, target: s.id })}
            />
          ))}
        </div>
      </div>
      <BottomActions>
        <Button variant="primary" size="lg" icon={Plus} className="bc-m-grow" onClick={() => navigate('/?new=1')} data-testid="m-new-project">
          {mt('projects.new')}
        </Button>
      </BottomActions>
      <ContextMenu state={menu} items={menuItems} onClose={() => setMenu(null)} label={mt('projects.menu')} />
    </div>
  );
}

const RUN_TONE: Record<RunStatus, 'ok' | 'err' | 'warn' | 'fg3'> = {
  ok: 'ok',
  error: 'err',
  syntax_error: 'err',
  unsupported: 'warn',
  timeout: 'warn',
  limit: 'warn',
  cancelled: 'fg3',
};

export function runTone(s: RunStatus) {
  return RUN_TONE[s] ?? 'fg3';
}

function ProjectOverview({ pid }: { pid: string }) {
  const mt = useMt();
  const navigate = useNavigate();
  const project = useProject(pid);
  const files = useFiles(pid);
  const runs = useRuns(pid);
  const changesets = useChangesets(pid);
  const open = useOpenProject();
  const lastRun = runs.data?.[0];
  const pending = (changesets.data ?? []).filter((c) => c.status === 'pending' || c.status === 'conflict');
  const go = (studio: string, q = '') => {
    if (!open.isPending && project.data && !project.data.opened_at) open.mutate(pid);
    navigate(`/p/${encodeURIComponent(pid)}/${studio}${q}`);
  };
  const fileList = files.data ?? [];

  if (project.error) {
    const notFound = isApiError(project.error) && project.error.status === 404;
    return (
      <div className="bc-m-screen">
        <AppBar title={pid} onBack={() => navigate('/')} />
        <EmptyState icon={FolderOpen} title={notFound ? mt('projects.notFound') : mt('projects.loadFailed')} description={errText(project.error)} actions={<Button onClick={() => navigate('/')}>{mt('projects.toList')}</Button>} />
      </div>
    );
  }

  const studios: { id: string; icon: typeof Code; label: string }[] = [
    { id: 'code', icon: Code, label: mt('studio.code') },
    { id: 'blocks', icon: Blocks, label: mt('studio.blocks') },
    { id: 'map', icon: MapIcon, label: mt('studio.map') },
    { id: 'exec', icon: Activity, label: mt('studio.exec') },
    { id: 'agents', icon: Bot, label: mt('studio.agents') },
    { id: 'app', icon: AppWindow, label: mt('studio.app') },
  ];

  return (
    <div className="bc-m-screen" data-testid="m-overview">
      <AppBar title={project.data?.name ?? pid} subtitle={pid} onBack={() => navigate('/')} />
      <div className="bc-m-scroll" data-m-scroll>
        {project.isLoading && <div className="bc-m-pad"><SkeletonRows rows={6} /></div>}
        {project.data?.description && <p className="bc-m-pad bc-muted bc-m-para">{project.data.description}</p>}
        <SectionTitle>{mt('overview.lastRun')}</SectionTitle>
        {lastRun ? (
          <ListRow
            icon={Activity}
            title={<StatusDot status={runTone(lastRun.status)}>{`${lastRun.run_id} · ${mt(`run.status.${lastRun.status}`)}`}</StatusDot>}
            subtitle={`${lastRun.entry} · ${mt('run.steps', { count: lastRun.steps })}`}
            chevron
            onTap={() => go('exec', `?run=${encodeURIComponent(lastRun.run_id)}`)}
          />
        ) : (
          <p className="bc-m-pad bc-faint">{runs.isLoading ? mt('common.loading') : mt('overview.noRuns')}</p>
        )}
        {pending.map((c) => (
          <ListRow
            key={c.id}
            icon={Sparkles}
            title={c.title}
            subtitle={mt('overview.changesetPending', { count: c.files.length })}
            trailing={<span className="bc-m-ai-tag">AI</span>}
            chevron
            onTap={() => navigate(`/p/${encodeURIComponent(pid)}/code?tab=ai&cs=${encodeURIComponent(c.id)}`)}
          />
        ))}
        <SectionTitle>{mt('overview.studios')}</SectionTitle>
        <div className="bc-m-grid" data-testid="m-studio-grid">
          {studios.map((s) => (
            <Button key={s.id} size="lg" icon={s.icon} onClick={() => go(s.id)} data-testid={`m-open-${s.id}`} className="bc-m-gridbtn">
              {s.label}
            </Button>
          ))}
        </div>
        <SectionTitle action={<Button variant="ghost" size="sm" onClick={() => go('code')}>{mt('overview.allFiles')}</Button>}>
          {mt('overview.files', { count: fileList.length })}
        </SectionTitle>
        {fileList.slice(0, 8).map((f) => (
          <ListRow
            key={f.path}
            icon={f.language === 'python' ? FileCode : File}
            title={<span className="bc-mono">{f.path}</span>}
            onTap={() => go('code', `?f=${encodeURIComponent(f.path)}`)}
          />
        ))}
      </div>
    </div>
  );
}

function CreateProject() {
  const mt = useMt();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const templates = useTemplates();
  const create = useCreateProject();
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<string>('calc_engine');
  const list = useMemo(() => templates.data ?? [], [templates.data]);
  const nameError = name && !name.trim() ? mt('create.nameRequired') : undefined;
  const problems = create.error ? problemsOf(create.error) : [];
  const submit = () => {
    const n = name.trim() || list.find((x) => x.id === template)?.id || 'project';
    create.mutate(
      { name: n, template_id: template },
      {
        onSuccess: (p) => {
          toast.ok(mt('create.created'), { message: p.id });
          navigate(`/?p=${encodeURIComponent(p.id)}`, { replace: true });
        },
      },
    );
  };
  return (
    <div className="bc-m-screen" data-testid="m-create">
      <AppBar title={mt('create.title')} onBack={() => navigate('/')} />
      <div className="bc-m-scroll" data-m-scroll>
        <div className="bc-m-pad bc-m-stack">
          <label className="bc-label" htmlFor="m-create-name">{mt('create.name')}</label>
          <Input
            id="m-create-name"
            data-testid="m-create-name"
            value={name}
            placeholder={template}
            onChange={(e) => setName(e.target.value)}
            className="bc-m-input"
            autoComplete="off"
            autoCapitalize="none"
          />
          {nameError && <span className="bc-m-error">{nameError}</span>}
        </div>
        <SectionTitle>{mt('create.template')}</SectionTitle>
        {templates.isLoading && <div className="bc-m-pad"><SkeletonRows rows={4} height={36} /></div>}
        {templates.error && <div className="bc-m-pad"><Banner kind="err">{errText(templates.error)}</Banner></div>}
        <div role="radiogroup" aria-label={mt('create.template')}>
          {list.map((tpl) => (
            <ListRow
              key={tpl.id}
              role="radio"
              aria-checked={template === tpl.id}
              data-testid={`m-tpl-${tpl.id}`}
              selected={template === tpl.id}
              leading={<span className={`bc-m-radio${template === tpl.id ? ' bc-m-radio--on' : ''}`} aria-hidden="true" />}
              title={templateText(tpl, t).name}
              subtitle={templateText(tpl, t).description}
              onTap={() => setTemplate(String(tpl.id))}
            />
          ))}
        </div>
        <SectionTitle>{mt('create.where')}</SectionTitle>
        <ListRow leading={<span className="bc-m-radio bc-m-radio--on" aria-hidden="true" />} title={mt('create.whereServer')} subtitle={mt('create.whereServerDesc')} />
        <ListRow
          className="bc-m-row--disabled"
          aria-disabled="true"
          leading={<span className="bc-m-radio" aria-hidden="true" />}
          title={mt('create.whereDevice')}
          subtitle={mt('create.whereDeviceDesc')}
        />
        {create.error && (
          <div className="bc-m-pad">
            <Banner kind="err" title={mt('create.failed')}>
              {errText(create.error)}
              {problems.map((p, i) => (
                <div key={i}>{typeof p === 'string' ? p : JSON.stringify(p)}</div>
              ))}
            </Banner>
          </div>
        )}
      </div>
      <BottomActions>
        <Button variant="primary" size="lg" className="bc-m-grow" loading={create.isPending} onClick={submit} data-testid="m-create-submit">
          {mt('create.submit')}
        </Button>
      </BottomActions>
    </div>
  );
}
