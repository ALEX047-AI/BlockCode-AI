/**
 * Нижние вкладки исполнения (заменяют заглушки фундамента с теми же id):
 * Execution Trace (`trace`), Variables (`variables`), Output (`output`).
 */
import { useTranslation } from 'react-i18next';
import { Activity, FileText, Variable } from 'lucide-react';
import { EmptyState } from '../../ds';
import { registerBottomTab, type DockPanelProps } from '../../shell/dockRegistry';
import { CallStack, EventList, OutputView, RunBadge, RunStatusLine, Timeline, VarsTable } from './parts';
import { useExecStore } from './store';

function NoRun() {
  const { t: tr } = useTranslation();
  return <EmptyState icon={Activity} title={tr('exec.empty.title')} description={tr('exec.empty.desc')} />;
}

function TraceTab(_: DockPanelProps) {
  const run = useExecStore((s) => s.run);
  if (run.phase === 'idle') return <NoRun />;
  return (
    <div className="bc-exec-tab">
      <div className="bc-exec-tab__head">
        <RunBadge run={run} />
        <RunStatusLine run={run} />
      </div>
      <Timeline compact />
      <div className="bc-exec-tab__body">
        <EventList />
      </div>
    </div>
  );
}

function VariablesTab(_: DockPanelProps) {
  const { t: tr } = useTranslation();
  const run = useExecStore((s) => s.run);
  if (run.phase === 'idle') return <NoRun />;
  return (
    <div className="bc-exec-tab bc-exec-tab--split">
      <section>
        <div className="bc-label bc-exec-h">{tr('exec.vars.title')}</div>
        <VarsTable />
      </section>
      <section>
        <div className="bc-label bc-exec-h">{tr('exec.stack.title')}</div>
        <CallStack />
      </section>
    </div>
  );
}

function OutputTab(_: DockPanelProps) {
  const run = useExecStore((s) => s.run);
  if (run.phase === 'idle') return <NoRun />;
  return <OutputView upToCursor={false} />;
}

// Ключи заголовков — из словаря exec (подключается в i18n.ts этой студии).
const TITLES = { trace: 'exec.tabs.trace', variables: 'exec.tabs.variables', output: 'exec.tabs.output' } as const;

let registered = false;

export function registerExecPanels(): void {
  if (registered) return;
  registered = true;
  registerBottomTab({ id: 'output', titleKey: true, title: TITLES.output, icon: FileText, component: OutputTab, order: 10 });
  registerBottomTab({ id: 'trace', titleKey: true, title: TITLES.trace, icon: Activity, component: TraceTab, order: 30 });
  registerBottomTab({ id: 'variables', titleKey: true, title: TITLES.variables, icon: Variable, component: VariablesTab, order: 40 });
}
