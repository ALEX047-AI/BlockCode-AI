/**
 * Live Execution (маршрут /p/:pid/exec): запуск проекта в двух режимах —
 * «Живое исполнение» (SSE, ● LIVE) и «Записанная трасса» (◉ ЗАПИСЬ) с воспроизведением записи.
 */
import './i18n';
import './exec.css';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { Play } from 'lucide-react';
import type { StudioProps } from '../../shell/StudioWorkspace';
import { useProject } from '../../api/hooks';
import { Banner, Button, EmptyState } from '../../ds';
import { BC_EVENTS, onBcEvent } from '../../shell/events';
import { useCommand } from '../../shell/commands';
import { i18n } from '../../i18n';
import { useNotifications } from '../../state/notifications';
import { parseLocation } from '../../shell/studios';
import { useProjectGraph, useRevealTarget } from '../../upg';
import { errorIndex, stepIndex, type RunState } from './model';
import { registerExecPanels } from './panels';
import { CallStack, EventInspector, EventList, ExportButton, OutputView, RunBadge, RunControls, RunHistory, RunStatusLine, SourceView, Timeline, VarsTable, VersionBadge, useVisibleEvents } from './parts';
import { cancelRun, installExecLineEmitter, setExecLineMapper, setExecQueryClient, startRun } from './runner';
import { useExecStore } from './store';
import { useFileMapping, useVersionDiff } from './versions';

/** Ключи команд палитры (словарь exec — в i18n.ts студии). */
const CMD = { run: 'exec.commands.run', cancel: 'exec.commands.cancel', next: 'exec.commands.next', prev: 'exec.commands.prev', toError: 'exec.commands.toError', cat: 'exec.commands.cat' } as const;

/* ------------------------------------------------ подключение модуля */

registerExecPanels();
installExecLineEmitter();

// Кнопка Run в TopBar: запрос запуска; студия стартует его при монтировании (или сразу, если открыта).
onBcEvent(BC_EVENTS.runRequest, ({ projectId, entry }) => {
  useExecStore.getState().requestRun({ projectId, entry, at: Date.now() });
});

/**
 * Первый щелчок Run до загрузки модуля студии: событие ушло без подписчиков и оболочка показала
 * тост «студия подключается». Подхватываем этот запрос (≤ 5 с) и убираем устаревший тост.
 */
const PENDING_KEY = 'shell.run.pendingStudio';
function consumeEarlyRunRequest(): void {
  const title = String(i18n.t(PENDING_KEY));
  const st = useNotifications.getState();
  const early = st.toasts.find((t) => t.title === title && Date.now() - t.createdAt < 5000);
  if (!early) return;
  st.dismiss(early.id);
  const pid = parseLocation(window.location.pathname).pid;
  if (pid) useExecStore.getState().requestRun({ projectId: pid, at: Date.now() });
}
consumeEarlyRunRequest();

/* ------------------------------------------------------------ студия */

function useRunRequests(pid: string) {
  const req = useExecStore((s) => s.pendingRequest);
  useEffect(() => {
    if (!req || req.projectId !== pid) return;
    useExecStore.getState().requestRun(null);
    const st = useExecStore.getState();
    void startRun(pid, { mode: st.modeChoice, entry: req.entry ?? st.entry ?? undefined, stdin: st.stdin ? st.stdin.split('\n') : [] });
  }, [req, pid]);
}

function VersionBanner({ run, changed, mapping, seq, file, from, to }: { run: RunState; changed: string[]; mapping: ReturnType<typeof useFileMapping> | null; seq?: number; file?: string; from?: number; to?: number | null }) {
  const { t: tr } = useTranslation();
  if (!changed.length || !run.runId) return null;
  return (
    <div style={{ padding: '6px 8px' }} data-testid="version-banner">
      <Banner kind="warn" title={`◎ ${tr('exec.badge.version')}`}>
        {tr('exec.version.banner', { files: changed.join(', ') })}
        {mapping?.loading && <div className="bc-faint">{tr('exec.version.loading')}</div>}
        {seq !== undefined && from !== undefined && to != null && <div className="bc-mono">{tr('exec.version.mapped', { seq, file, from, to })}</div>}
        {seq !== undefined && from !== undefined && to == null && mapping && !mapping.loading && (
          <div className="bc-mono">{tr('exec.version.unmapped', { line: from, reason: tr(mapping.noSnapshot ? 'exec.version.reasonNoSnapshot' : 'exec.version.reasonNoFunction') })}</div>
        )}
      </Banner>
    </div>
  );
}

export default function ExecutionStudio({ pid }: StudioProps) {
  const { t: tr } = useTranslation();
  const qc = useQueryClient();
  const project = useProject(pid);
  const graphQ = useProjectGraph(pid);
  const run = useExecStore((s) => s.run);
  const cursor = useExecStore((s) => s.cursor);
  const visible = useVisibleEvents();
  const live = run.phase === 'running' || run.phase === 'starting';

  useEffect(() => {
    setExecQueryClient(qc);
  }, [qc]);
  useRunRequests(pid);

  // Запуск другого проекта не показываем как текущий.
  useEffect(() => {
    const st = useExecStore.getState();
    if (st.run.projectId && st.run.projectId !== pid && st.run.phase !== 'running') st.reset();
  }, [pid]);

  const ev = cursor !== null ? run.events[cursor] : undefined;
  const { changed } = useVersionDiff(pid, run);
  const fileChanged = !!ev && changed.includes(ev.file);
  const mapping = useFileMapping(pid, ev?.file ?? null, ev ? run.fileVersions[ev.file] ?? null : null, fileChanged);
  const mapped = useMemo(() => (ev && fileChanged ? mapping.map(ev.func, ev.line) : null), [ev, fileChanged, mapping]);
  const currentLine = ev ? (fileChanged ? (mapped?.mapped ? mapped.line : null) : ev.line) : null;

  // Сопоставитель для события 'exec:line' (Code Studio показывает текущую версию файла).
  useEffect(() => {
    if (!ev || !fileChanged) {
      setExecLineMapper(null);
      return;
    }
    const file = ev.file;
    setExecLineMapper((f, func, line) => {
      if (f !== file) return null;
      const m = mapping.map(func, line);
      return m.mapped ? m.line : null;
    });
    return () => setExecLineMapper(null);
  }, [ev, fileChanged, mapping]);

  // Проекция reveal 'exec': первое событие функции/модуля.
  useRevealTarget('exec', {
    reveal: async (entityId) => {
      const graph = graphQ.data?.graph;
      const node = graph?.nodes.find((n) => n.id === entityId);
      const st = useExecStore.getState();
      if (!node?.file) return null;
      const mod = graph?.nodes.find((n) => n.kind === 'Module' && n.file === node.file);
      const func = node.kind === 'Module' || node.kind === 'File' ? '<module>' : mod?.qualname && node.qualname.startsWith(`${mod.qualname}.`) ? node.qualname.slice(mod.qualname.length + 1) : node.name;
      const idx = st.run.events.findIndex((e) => e.file === node.file && (func === '<module>' || e.func === func));
      if (idx < 0) return null;
      st.select(idx);
      await new Promise((r) => setTimeout(r, 50));
      return document.getElementById(`ev-${idx}`);
    },
  });

  const go = (i: number | null): void => {
    if (i !== null) useExecStore.getState().select(i);
  };
  useCommand({ id: 'exec.run', title: CMD.run, titleKey: true, category: CMD.cat, run: () => {
    const st = useExecStore.getState();
    void startRun(pid, { mode: st.modeChoice, entry: st.entry ?? undefined, stdin: st.stdin ? st.stdin.split('\n') : [] });
  } });
  useCommand({ id: 'exec.cancel', title: CMD.cancel, titleKey: true, category: CMD.cat, when: () => live, run: () => void cancelRun() });
  useCommand({ id: 'exec.next', title: CMD.next, titleKey: true, category: CMD.cat, when: () => !live && run.events.length > 0, run: () => go(stepIndex(visible, useExecStore.getState().cursor, 1)) });
  useCommand({ id: 'exec.prev', title: CMD.prev, titleKey: true, category: CMD.cat, when: () => !live && run.events.length > 0, run: () => go(stepIndex(visible, useExecStore.getState().cursor, -1)) });
  useCommand({ id: 'exec.toError', title: CMD.toError, titleKey: true, category: CMD.cat, when: () => errorIndex(run.events) >= 0, run: () => go(errorIndex(run.events)) });

  const entry = useExecStore((s) => s.entry) ?? project.data?.settings?.execution?.entry ?? 'main.py';
  const errorLine = run.error && ev && ev.file === run.error.file && (cursor === errorIndex(run.events)) ? (fileChanged ? currentLine : run.error.line) : null;

  return (
    <div className="bc-exec" data-testid="exec-studio">
      <div className="bc-exec__bar">
        <RunControls pid={pid} />
        <div className="bc-exec__state">
          <RunBadge run={run} />
          <VersionBadge files={changed} />
          <RunStatusLine run={run} />
          <ExportButton pid={pid} />
        </div>
      </div>
      {!live && run.events.length > 0 && <Timeline />}
      {run.phase === 'failed' && (
        <div style={{ padding: '6px 10px' }}>
          <Banner kind="err" title={tr('exec.failed.title')}>
            {run.failure} {run.events.length > 0 && tr('exec.failed.partial', { count: run.events.length })}
          </Banner>
        </div>
      )}
      <div className="bc-exec__body">
        <aside className="bc-exec__left">
          <div className="bc-label bc-exec-h">{tr('exec.history.title')}</div>
          <div className="bc-exec__history">
            <RunHistory pid={pid} />
          </div>
          <div className="bc-label bc-exec-h">
            {tr('exec.events.title')} · {run.events.length}
            {live && <span className="bc-exec-live-dot"> ● </span>}
          </div>
          <EventList />
        </aside>
        <section className="bc-exec__center">
          {run.phase === 'idle' ? (
            <EmptyState
              icon={Play}
              title={tr('exec.empty.title')}
              description={tr('exec.empty.desc')}
              actions={
                <Button variant="primary" icon={Play} onClick={() => void startRun(pid, { mode: useExecStore.getState().modeChoice, entry })}>
                  {tr('exec.empty.run', { entry })}
                </Button>
              }
            />
          ) : (
            <>
              <div className="bc-exec__src">
                <SourceView
                  pid={pid}
                  file={ev?.file && ev.line > 0 ? ev.file : run.error?.file ?? null}
                  line={ev && ev.line > 0 ? currentLine : null}
                  errorLine={errorLine}
                  live={live}
                  banner={fileChanged ? <VersionBanner run={run} changed={changed} mapping={mapping} seq={ev?.seq} file={ev?.file} from={ev?.line} to={currentLine} /> : changed.length ? <VersionBanner run={run} changed={changed} mapping={null} /> : null}
                />
              </div>
              <div className="bc-exec__out">
                <div className="bc-label bc-exec-h">{tr('exec.output.title')}</div>
                <OutputView />
              </div>
            </>
          )}
        </section>
        <aside className="bc-exec__right">
          <section>
            <div className="bc-label bc-exec-h">{tr('exec.vars.title')}</div>
            <VarsTable />
          </section>
          <section>
            <div className="bc-label bc-exec-h">{tr('exec.stack.title')}</div>
            <CallStack />
          </section>
          <section>
            <div className="bc-label bc-exec-h">{tr('exec.inspector.title')}</div>
            <EventInspector pid={pid} currentLine={currentLine} />
          </section>
        </aside>
      </div>
    </div>
  );
}
