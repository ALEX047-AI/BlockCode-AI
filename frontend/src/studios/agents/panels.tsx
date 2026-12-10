/** Панели дока Agent Studio: слева — палитра и список агентов, справа — инспектор, снизу — запуск. */
import { useMemo } from 'react';
import { Tabs, TextArea } from '../../ds';
import type { DockPanelProps } from '../../shell/dockRegistry';
import { useAgents } from './store';
import { inputPorts, outputPorts, indexIssues, sameWorkflow, specMap, pruneDanglingEdges, removeNodes, updateNode } from './model';
import { NodePalette, WorkflowList } from './Palette';
import { NodeInspector, PermissionMatrix } from './Inspector';
import { BottomPanel } from './RunPanel';
import { useAT } from './i18n';

function Inactive() {
  const at = useAT();
  return <div className="ag-muted ag-pad">{at('canvas.empty')}</div>;
}

export function AgentsLeftPanel(_: DockPanelProps) {
  const s = useAgents();
  const dirty = !!s.draft && !sameWorkflow(s.draft, s.saved);
  if (!s.ctl) return <Inactive />;
  const ctl = s.ctl;
  return (
    <div className="ag-left ag-dockpanel" data-testid="ag-left">
      <NodePalette specs={s.specs} loading={s.specsLoading} error={s.specsError} aiReady={s.ai.ready} onAdd={ctl.addNodeOfType} disabled={!s.draft} />
      <WorkflowList
        workflows={s.workflows}
        loading={s.listLoading}
        activeId={s.activeId}
        dirtyId={dirty ? s.activeId : null}
        onOpen={ctl.requestOpen}
        onCreate={() => void ctl.create()}
        onImport={ctl.importFile}
        onDemos={() => void ctl.addDemos()}
        onDelete={ctl.requestDelete}
        demosBusy={s.busy.demos}
      />
    </div>
  );
}

export function AgentsRightPanel(_: DockPanelProps) {
  const at = useAT();
  const s = useAgents();
  const specs = useMemo(() => specMap(s.specs), [s.specs]);
  const idx = useMemo(() => indexIssues(s.issues), [s.issues]);
  if (!s.ctl) return <Inactive />;
  const draft = s.draft;
  const sel = draft?.nodes.find((n) => n.id === s.selected) ?? null;
  return (
    <div className="ag-right ag-dockpanel" data-testid="ag-right">
      <Tabs<'node' | 'perms' | 'data'>
        label={at('inspector.tabs.node')}
        value={s.rightTab}
        onChange={(v) => s.set({ rightTab: v })}
        items={[
          { id: 'node', label: at('inspector.tabs.node') },
          { id: 'perms', label: at('inspector.tabs.perms') },
          { id: 'data', label: at('inspector.tabs.data') },
        ]}
      />
      <div className="ag-right__body">
        {!draft && <Inactive />}
        {draft && s.rightTab === 'node' && (
          <NodeInspector
            node={sel}
            spec={sel ? specs[sel.type] : undefined}
            specs={specs}
            inputs={sel ? inputPorts(sel, specs) : []}
            outputs={sel ? outputPorts(sel, specs) : []}
            issues={sel ? idx.nodes.get(sel.id) ?? [] : []}
            state={sel ? s.run?.node_states[sel.id] : undefined}
            ai={s.ai}
            onChange={(patch) => sel && s.setDraft((d) => pruneDanglingEdges(updateNode(d, sel.id, patch), specs))}
            onDelete={() => {
              if (!sel) return;
              s.setDraft((d) => removeNodes(d, [sel.id]));
              s.set({ selected: null });
            }}
            onShowOnMap={s.ctl.showOnMap}
          />
        )}
        {draft && s.rightTab === 'perms' && <PermissionMatrix wf={draft} specs={specs} onChange={(wf) => s.setDraft(() => wf)} />}
        {draft && s.rightTab === 'data' && (
          <div className="ag-stack ag-pad">
            <TextArea label={at('data.description')} rows={4} value={draft.description} onChange={(e) => s.setDraft((d) => ({ ...d, description: e.target.value }))} />
            {s.run && s.run.output !== undefined && s.run.output !== null && (
              <>
                <div className="ag-kicker">{at('run.output')}</div>
                <pre className="ag-code" data-testid="ag-run-output">
                  {JSON.stringify(s.run.output, null, 2)}
                </pre>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function AgentsRunPanel(_: DockPanelProps) {
  const s = useAgents();
  if (!s.ctl || !s.draft) return <Inactive />;
  const ctl = s.ctl;
  return (
    <BottomPanel
      tab={s.bottomTab}
      onTab={(v) => s.set({ bottomTab: v })}
      run={s.run}
      runs={s.runs}
      wf={s.draft}
      selected={s.selected}
      issues={s.issues}
      onSelectNode={(id) => s.set({ selected: id, bottomTab: 'io' })}
      onSelectIssue={ctl.focusIssue}
      onOpenRun={(r) => s.set({ run: r })}
    />
  );
}
