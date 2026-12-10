/**
 * Preview: iframe sandbox="allow-scripts" (без allow-same-origin) со srcdoc из /app/preview,
 * размеры экрана, обновление, диагностика /app/validate, журнал запросов через postMessage.
 * Export: проверки /app/export/check, скачивание zip, предпросмотр /app/generate в read-only
 * Monaco, «Записать в проект» через /app/write → changeset и его ревью.
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, Download, FileCode, FolderInput, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react';
import { Banner, Button, EmptyState, Icon, SegmentedControl, Select, SkeletonRows, StatusDot } from '../../ds';
import type { Changeset } from '../../api/types';
import { isApiError } from '../../api/errors';
import { toast } from '../../state/notifications';
import { appApi } from './api';
import { DEVICE_WIDTH, PREVIEW_MSG, PREVIEW_SANDBOX, injectPreviewBridge } from './model';
import { useAppBuilder } from './store';
import type { Device, ExportCheckResult, GeneratedFile } from './types';
import { usePT } from './i18n';
import { useFitScale } from './UiDesigner';
import { IssueList, PaneTitle } from './parts';

const CodeView = lazy(() => import('./CodeView'));

function errText(e: unknown): string {
  return isApiError(e) ? e.message : e instanceof Error ? e.message : String(e);
}

/* ---------------------------------------------------------------- Preview */

/** iframe превью: только allow-scripts — скрипт превью не получает origin IDE. */
export function PreviewFrame({ html, device, title }: { html: string; device: Device; title: string }) {
  const width = DEVICE_WIDTH[device];
  const [wrapRef, scale] = useFitScale(width);
  const srcDoc = useMemo(() => injectPreviewBridge(html), [html]);
  return (
    <div className="ab-preview__frame-wrap" ref={wrapRef}>
      <div className="ab-muted ab-mono ab-small">
        {title} · {width}px · {Math.round(scale * 100)} %
      </div>
      <div className="ab-preview__device" style={{ width: width * scale, height: 720 * scale }}>
        <iframe
          className="ab-preview__frame"
          title={title}
          sandbox={PREVIEW_SANDBOX}
          srcDoc={srcDoc}
          style={{ width, height: 720, transform: `scale(${scale})` }}
          data-testid={`ab-preview-iframe-${device}`}
        />
      </div>
    </div>
  );
}

export function PreviewPane() {
  const pt = usePT();
  const s = useAppBuilder();
  const [mode, setMode] = useState<Device | 'all'>('desktop');
  const model = s.model!;
  const [page, setPage] = useState<string>(model.ui.pages[0]?.id ?? '');
  const savedKey = useMemo(() => JSON.stringify(s.saved), [s.saved]);
  const q = useQuery({
    queryKey: ['app', s.pid, 'preview', page, savedKey],
    queryFn: async ({ signal }) => {
      await s.ctl?.ensureSaved();
      return appApi.preview(s.pid!, page || undefined, signal);
    },
    enabled: !!s.pid,
    staleTime: Infinity,
  });
  const rootRef = useRef<HTMLDivElement>(null);
  // Журнал запросов превью: принимаем только сообщения от своих iframe.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      const frames = Array.from(rootRef.current?.querySelectorAll('iframe') ?? []);
      if (!frames.some((f) => f.contentWindow === e.source)) return;
      const d = e.data as { type?: string; text?: string } | null;
      if (!d || d.type !== PREVIEW_MSG || typeof d.text !== 'string') return;
      const st = useAppBuilder.getState();
      st.set({ previewLog: [...st.previewLog, { at: Date.now(), text: d.text.slice(0, 2000) }].slice(-200) });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  const devices: Device[] = mode === 'all' ? ['desktop', 'tablet', 'mobile'] : [mode];
  return (
    <div className="ab-canvas" data-testid="ab-preview" ref={rootRef}>
      <div className="ab-canvas__bar">
        <SegmentedControl<Device | 'all'>
          label="Device"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'desktop', label: pt('ui.device.desktop') },
            { value: 'tablet', label: pt('ui.device.tablet') },
            { value: 'mobile', label: pt('ui.device.mobile') },
            { value: 'all', label: pt('preview.all') },
          ]}
        />
        {model.ui.pages.length > 1 && <Select value={page} options={model.ui.pages.map((p) => ({ value: p.id, label: p.name }))} onChange={setPage} aria-label={pt('preview.page')} />}
        <Button size="sm" variant="ghost" icon={RefreshCw} loading={q.isFetching} onClick={() => void q.refetch()} data-testid="ab-preview-refresh">
          {pt('preview.refresh')}
        </Button>
        <span className="ab-muted ab-small ab-mono">{pt('preview.sandbox')}</span>
      </div>
      {q.data && <div className="ab-pad-x"><Banner kind="info">{q.data.note || pt('preview.note')}</Banner></div>}
      <div className={`ab-preview${mode === 'all' ? ' ab-preview--all' : ''}`}>
        {q.isLoading && <SkeletonRows rows={6} />}
        {q.error && <Banner kind="err" title={pt('preview.failed')}>{errText(q.error)}</Banner>}
        {q.data && devices.map((d) => <PreviewFrame key={d} html={q.data.html} device={d} title={pt(`ui.device.${d}`)} />)}
      </div>
    </div>
  );
}

export function PreviewSide() {
  const pt = usePT();
  const s = useAppBuilder();
  return (
    <div className="ab-side" data-testid="ab-preview-side">
      <PaneTitle
        actions={
          <Button size="sm" variant="ghost" icon={Trash2} onClick={() => s.set({ previewLog: [] })}>
            {pt('preview.clear')}
          </Button>
        }
      >
        {pt('preview.log')}
      </PaneTitle>
      {s.previewLog.length === 0 ? (
        <div className="ab-muted ab-pad">{pt('preview.logEmpty')}</div>
      ) : (
        <ol className="ab-reqlog" data-testid="ab-preview-log">
          {s.previewLog.map((l, i) => (
            <li key={i}>
              <span className="ab-mono ab-muted">{new Date(l.at).toLocaleTimeString()}</span> <span className="ab-mono">{l.text}</span>
            </li>
          ))}
        </ol>
      )}
      <PaneTitle
        actions={
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void s.ctl?.validate()}>
            {pt('preview.refresh')}
          </Button>
        }
      >
        {pt('preview.diagnostics')}
      </PaneTitle>
      <IssueList issues={s.serverIssues} empty={pt('preview.noIssues')} />
    </div>
  );
}

/* ----------------------------------------------------------------- Export */

const CHECK_TONE: Record<string, 'ok' | 'err' | 'fg3' | 'warn'> = { ok: 'ok', failed: 'err', skipped: 'fg3', warn: 'warn' };

export function ExportChecks({ result }: { result: ExportCheckResult | null }) {
  const pt = usePT();
  if (!result) return <div className="ab-muted">{pt('export.notChecked')}</div>;
  return (
    <ul className="ab-checks" data-testid="ab-export-checks" data-ok={result.ok ? 'true' : 'false'}>
      {result.checks.map((c) => (
        <li key={c.id} className={`ab-check ab-check--${c.status}`}>
          <StatusDot status={CHECK_TONE[c.status] ?? 'warn'}>{pt(`export.status.${c.status in CHECK_TONE ? c.status : 'warn'}`)}</StatusDot>
          <span className="ab-mono ab-check__id">{c.id}</span>
          <span>{c.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Дерево файлов из плоского списка путей: каталог → файлы. */
export function groupFiles(files: GeneratedFile[]): { dir: string; files: GeneratedFile[] }[] {
  const map = new Map<string, GeneratedFile[]>();
  for (const f of files) {
    const i = f.path.lastIndexOf('/');
    const dir = i >= 0 ? f.path.slice(0, i) : '';
    map.set(dir, [...(map.get(dir) ?? []), f]);
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dir, list]) => ({ dir, files: list.sort((x, y) => x.path.localeCompare(y.path)) }));
}

export function ExportPane() {
  const pt = usePT();
  const s = useAppBuilder();
  const [checks, setChecks] = useState<ExportCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [files, setFiles] = useState<GeneratedFile[] | null>(null);
  const [generating, setGenerating] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [changeset, setChangeset] = useState<Changeset | null>(null);
  const pid = s.pid!;

  const runChecks = async () => {
    setChecking(true);
    try {
      if (!(await s.ctl?.ensureSaved())) return;
      setChecks(await appApi.exportCheck(pid));
    } catch (e) {
      toast.err(pt('toast.exportFailed'), { message: errText(e) });
    } finally {
      setChecking(false);
    }
  };
  const generate = async () => {
    setGenerating(true);
    try {
      if (!(await s.ctl?.ensureSaved())) return;
      const r = await appApi.generate(pid);
      setFiles(r.files);
      setActive((cur) => cur ?? r.files.find((f) => f.path.endsWith('main.py'))?.path ?? r.files[0]?.path ?? null);
    } catch (e) {
      toast.err(pt('toast.exportFailed'), { message: errText(e) });
    } finally {
      setGenerating(false);
    }
  };
  const download = async () => {
    setDownloading(true);
    try {
      if (!(await s.ctl?.ensureSaved())) return;
      await appApi.exportZip(pid);
      toast.ok(pt('export.downloaded'));
    } catch (e) {
      toast.err(pt('toast.exportFailed'), { message: errText(e) });
    } finally {
      setDownloading(false);
    }
  };
  const write = async () => {
    setWriting(true);
    try {
      if (!(await s.ctl?.ensureSaved())) return;
      const cs = await appApi.write(pid);
      setChangeset(cs);
      toast.ok(pt('toast.written'), { message: cs.title, action: { label: pt('export.openReview'), run: () => openReview(pid, cs.id) } });
    } catch (e) {
      toast.err(pt('toast.writeFailed'), { message: errText(e) });
    } finally {
      setWriting(false);
    }
  };
  const decide = async (apply: boolean) => {
    if (!changeset) return;
    try {
      const cs = apply ? await appApi.applyChangeset(pid, changeset.id) : await appApi.rejectChangeset(pid, changeset.id);
      setChangeset(cs);
      toast.ok(apply ? pt('export.applied') : pt('export.rejected'));
    } catch (e) {
      toast.err(pt('toast.writeFailed'), { message: errText(e) });
    }
  };
  const file = files?.find((f) => f.path === active) ?? null;
  return (
    <div className="ab-canvas" data-testid="ab-export">
      <div className="ab-canvas__bar">
        <Button size="sm" icon={ShieldCheck} loading={checking} onClick={() => void runChecks()} data-testid="ab-export-check">
          {pt('export.check')}
        </Button>
        <Button
          size="sm"
          variant="primary"
          icon={Download}
          loading={downloading}
          disabled={!checks?.ok}
          disabledReason={!checks?.ok ? pt('export.downloadDisabled') : undefined}
          onClick={() => void download()}
          data-testid="ab-export-download"
        >
          {pt('export.download')}
        </Button>
        <Button size="sm" variant="ghost" icon={FileCode} loading={generating} onClick={() => void generate()} data-testid="ab-export-generate">
          {pt('export.generate')}
        </Button>
        <Button size="sm" variant="ghost" icon={FolderInput} loading={writing} onClick={() => void write()} title={pt('export.writeHint')} data-testid="ab-export-write">
          {pt('export.write')}
        </Button>
      </div>
      <div className="ab-export">
        <section className="ab-export__checks">
          <div className="ab-kicker">{pt('export.checks')}</div>
          <ExportChecks result={checks} />
          {changeset && (
            <div className="ab-changeset" data-testid="ab-changeset">
              <div className="ab-kicker">
                {pt('export.changeset', { id: changeset.id })} · {changeset.status}
              </div>
              <div className="ab-muted">{changeset.explanation}</div>
              <ul className="ab-cs-files">
                {changeset.files.map((f) => (
                  <li key={f.path} className="ab-mono">
                    <span className={`ab-cs-status ab-cs-status--${f.status}`}>{f.status === 'added' ? 'A' : f.status === 'deleted' ? 'D' : 'M'}</span> {f.path}
                  </li>
                ))}
              </ul>
              <div className="ab-row-actions">
                <Button size="sm" variant="ghost" onClick={() => openReview(pid, changeset.id)}>
                  {pt('export.openReview')}
                </Button>
                {changeset.status === 'pending' || changeset.status === 'conflict' ? (
                  <>
                    <Button size="sm" variant="danger" icon={X} onClick={() => void decide(false)}>
                      {pt('export.reject')}
                    </Button>
                    <Button size="sm" variant="primary" icon={Check} onClick={() => void decide(true)}>
                      {pt('export.apply')}
                    </Button>
                  </>
                ) : null}
              </div>
            </div>
          )}
        </section>
        <section className="ab-export__files">
          {!files ? (
            <EmptyState icon={FileCode} title={pt('export.generate')} description={pt('export.writeHint')} />
          ) : (
            <div className="ab-files" data-testid="ab-export-files">
              <ul className="ab-files__tree">
                <li className="ab-muted ab-small">{pt('export.files', { count: files.length })}</li>
                {groupFiles(files).map((g) => (
                  <li key={g.dir}>
                    {g.dir && <div className="ab-files__dir ab-mono">{g.dir}/</div>}
                    {g.files.map((f) => (
                      <button key={f.path} type="button" className={`ab-files__file ab-mono${f.path === active ? ' is-on' : ''}`} onClick={() => setActive(f.path)}>
                        <Icon icon={FileCode} size={12} /> {f.path.split('/').pop()}
                      </button>
                    ))}
                  </li>
                ))}
              </ul>
              <div className="ab-files__view">
                {file && (
                  <>
                    <div className="ab-muted ab-mono ab-small">
                      {file.path} · {pt('export.readOnly')}
                    </div>
                    <div className="ab-monaco">
                      <Suspense fallback={<SkeletonRows rows={10} />}>
                        <CodeView path={file.path} value={file.content} language={file.language} />
                      </Suspense>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

/** Открыть ревью changeset: событие для модуля AI (ChangesetReview), если он подключён. */
export function openReview(projectId: string, changesetId: string): void {
  window.dispatchEvent(new CustomEvent('bc:open-changeset', { detail: { projectId, changesetId } }));
}
