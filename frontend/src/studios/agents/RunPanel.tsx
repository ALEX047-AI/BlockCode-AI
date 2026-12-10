/** Нижняя панель запуска: RunLog, IoViewer, история запусков, диагностика; ApprovalCard и RunBanner. */
import { useState } from 'react';
import { Check, PlugZap, RotateCcw, Square, X } from 'lucide-react';
import { Banner, Button, StatusDot, Tabs, TextArea } from '../../ds';
import { openAiConnectionManager } from '../../shell/events';
import type { Issue, WfNode, Workflow, WorkflowRun } from './types';
import { RUN_TONE, NODE_TONE, blockedNodes, formatMs, nodeInputs, stringifyValue, type SpecMap } from './model';
import { useAT } from './i18n';

export type BottomTab = 'log' | 'io' | 'history' | 'diagnostics';

export function RunLog({ run, wf, onSelectNode }: { run: WorkflowRun | null; wf: Workflow; onSelectNode: (id: string) => void }) {
  const at = useAT();
  if (!run) return <div className="ag-muted ag-pad">{at('bottom.noRun')}</div>;
  const title = (id?: string | null) => (id ? wf.nodes.find((n) => n.id === id)?.title || id : at('bottom.workflowLevel'));
  return (
    <ol className="ag-log" data-testid="ag-runlog">
      {run.log.map((e, i) => (
        <li key={i} className={`ag-log__row ag-log__row--${e.level}`}>
          <span className="ag-log__t ag-mono">{formatMs(e.t_ms)}</span>
          {e.node_id ? (
            <button type="button" className="ag-log__node" onClick={() => onSelectNode(e.node_id!)}>
              {title(e.node_id)}
            </button>
          ) : (
            <span className="ag-log__node ag-muted">{title(null)}</span>
          )}
          <span className="ag-log__msg">{e.message}</span>
        </li>
      ))}
    </ol>
  );
}

export function IoViewer({ run, wf, nodeId }: { run: WorkflowRun | null; wf: Workflow; nodeId: string | null }) {
  const at = useAT();
  if (!nodeId) return <div className="ag-muted ag-pad">{at('bottom.selectNode')}</div>;
  const st = run?.node_states[nodeId];
  const node = wf.nodes.find((n) => n.id === nodeId);
  const ins = run ? nodeInputs(wf, run, nodeId) : [];
  const input = node?.type === 'Trigger' ? [{ from: 'run', port: 'input', value: run?.input }] : ins;
  return (
    <div className="ag-io" data-testid="ag-io">
      <div className="ag-io__head">
        <span className="ag-mono">{node?.title || nodeId}</span>
        {st && <StatusDot status={NODE_TONE[st.status]}>{at(`status.${st.status}`)}</StatusDot>}
        {st && st.started_ms != null && <span className="ag-muted ag-mono">{at('bottom.timing', { start: st.started_ms?.toFixed(1), end: st.ended_ms?.toFixed(1) ?? '…' })}</span>}
      </div>
      {!run || !st ? (
        <div className="ag-muted">{at('bottom.noRun')}</div>
      ) : (
        <div className="ag-io__cols">
          <section>
            <div className="ag-kicker">{at('bottom.input')}</div>
            {input.length === 0 && <pre className="ag-code">—</pre>}
            {input.map((x, i) => (
              <div key={i}>
                <div className="ag-muted ag-mono">← {x.from}.{x.port}</div>
                <pre className="ag-code">{stringifyValue(x.value)}</pre>
              </div>
            ))}
          </section>
          <section>
            <div className="ag-kicker">{st.error ? at('bottom.error') : at('bottom.output')}</div>
            <pre className={`ag-code${st.error ? ' ag-code--err' : ''}`} data-testid="ag-io-output">
              {st.error ? st.error : stringifyValue(st.output)}
            </pre>
          </section>
        </div>
      )}
    </div>
  );
}

export function RunHistory({ runs, activeId, onOpen }: { runs: WorkflowRun[]; activeId: string | null; onOpen: (r: WorkflowRun) => void }) {
  const at = useAT();
  if (!runs.length) return <div className="ag-muted ag-pad">{at('bottom.noHistory')}</div>;
  return (
    <ul className="ag-history" data-testid="ag-history">
      {runs.map((r) => (
        <li key={r.id}>
          <button type="button" className={`ag-history__row${r.id === activeId ? ' is-on' : ''}`} onClick={() => onOpen(r)}>
            <span className="ag-mono">{r.id}</span>
            <StatusDot status={RUN_TONE[r.status]}>{at(`runStatus.${r.status}`)}</StatusDot>
            <span className="ag-history__input ag-mono">{stringifyValue(r.input).slice(0, 60)}</span>
            <span className="ag-muted">{new Date(r.started_at).toLocaleTimeString()}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function Diagnostics({ issues, onSelect }: { issues: Issue[]; onSelect: (i: Issue) => void }) {
  const at = useAT();
  if (!issues.length) return <div className="ag-muted ag-pad" data-testid="ag-diagnostics">{at('bottom.noIssues')}</div>;
  return (
    <ul className="ag-diag" data-testid="ag-diagnostics">
      {issues.map((i, n) => (
        <li key={n}>
          <button type="button" className={`ag-issue ag-issue--${i.level}`} onClick={() => onSelect(i)}>
            <StatusDot status={i.level === 'error' ? 'err' : 'warn'}>{i.code}</StatusDot>
            <span>{i.message}</span>
            {(i.node_id || i.edge_id) && <span className="ag-muted ag-mono">{i.node_id ?? i.edge_id}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function ApprovalCard({ run, wf, busy, onDecide }: { run: WorkflowRun; wf: Workflow; busy: boolean; onDecide: (approved: boolean, comment: string) => void }) {
  const at = useAT();
  const [comment, setComment] = useState('');
  const nodeId = run.awaiting_node ?? Object.entries(run.node_states).find(([, s]) => s.status === 'waiting')?.[0] ?? '';
  const node: WfNode | undefined = wf.nodes.find((n) => n.id === nodeId);
  const ins = nodeInputs(wf, run, nodeId);
  return (
    <div className="ag-approval" role="region" aria-label={at('approval.title', { node: nodeId })} data-testid="ag-approval">
      <div className="ag-approval__title">{at('approval.title', { node: node?.title || nodeId })}</div>
      <div className="ag-approval__msg">{String(node?.config.message ?? '')}</div>
      {ins.length > 0 && (
        <>
          <div className="ag-kicker">{at('approval.value')}</div>
          <pre className="ag-code">{stringifyValue(ins[0].value)}</pre>
        </>
      )}
      <TextArea label={at('approval.comment')} rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
      <div className="ag-row-actions">
        <Button variant="primary" size="sm" icon={Check} loading={busy} onClick={() => onDecide(true, comment)} data-testid="ag-approve">
          {at('approval.approve')}
        </Button>
        <Button variant="danger" size="sm" icon={X} disabled={busy} onClick={() => onDecide(false, comment)} data-testid="ag-reject">
          {at('approval.reject')}
        </Button>
      </div>
    </div>
  );
}

export function RunBanner({
  run,
  wf,
  specs,
  onCancel,
  onRerun,
  cancelling,
}: {
  run: WorkflowRun;
  wf: Workflow;
  specs: SpecMap;
  onCancel: () => void;
  onRerun: () => void;
  cancelling: boolean;
}) {
  const at = useAT();
  const elapsed = Math.max(0, ...run.log.map((l) => l.t_ms));
  const active = run.status === 'running' || run.status === 'awaiting_approval';
  const blocked = blockedNodes(run, wf, specs);
  const needsAi = blocked.some((b) => b.needsAi);
  return (
    <div className={`ag-runbanner ag-runbanner--${run.status}`} data-testid="ag-runbanner" data-status={run.status}>
      <StatusDot status={RUN_TONE[run.status]}>
        {at('run.banner', { id: run.id })} · {at(`runStatus.${run.status}`)}
      </StatusDot>
      <span className="ag-muted ag-mono">
        {at('run.elapsed', { s: formatMs(elapsed) })} · {at('run.steps', { n: run.steps })} · {at('run.llmCalls', { n: run.llm_calls })}
      </span>
      {(run.error || run.blocked_reason) && <span className={run.status === 'blocked' ? 'ag-tone--warn' : 'ag-tone--err'}>{run.blocked_reason || run.error}</span>}
      <span className="ag-runbanner__actions">
        {needsAi && (
          <Button size="sm" icon={PlugZap} onClick={() => openAiConnectionManager()} data-testid="ag-run-connect-ai">
            {at('inspector.connectAi')}
          </Button>
        )}
        {active ? (
          <Button size="sm" variant="danger" icon={Square} loading={cancelling} onClick={onCancel} data-testid="ag-cancel">
            {at('run.cancel')}
          </Button>
        ) : (
          <Button size="sm" icon={RotateCcw} onClick={onRerun} data-testid="ag-rerun">
            {at('run.rerun')}
          </Button>
        )}
      </span>
    </div>
  );
}

export function BlockedBanner({ run, wf, specs }: { run: WorkflowRun; wf: Workflow; specs: SpecMap }) {
  const at = useAT();
  const list = blockedNodes(run, wf, specs);
  if (!list.length) return null;
  return (
    <>
      {list.map((b) => (
        <Banner
          key={b.nodeId}
          kind="warn"
          title={at('blocked.title', { node: b.nodeId })}
          actions={
            b.needsAi ? (
              <Button size="sm" icon={PlugZap} onClick={() => openAiConnectionManager()}>
                {at('inspector.connectAi')}
              </Button>
            ) : undefined
          }
        >
          {b.reason}
          {b.needsAi ? ` ${at('blocked.aiHint')}` : ''}
        </Banner>
      ))}
    </>
  );
}

export function BottomPanel({
  tab,
  onTab,
  run,
  runs,
  wf,
  selected,
  issues,
  onSelectNode,
  onSelectIssue,
  onOpenRun,
}: {
  tab: BottomTab;
  onTab: (t: BottomTab) => void;
  run: WorkflowRun | null;
  runs: WorkflowRun[];
  wf: Workflow;
  selected: string | null;
  issues: Issue[];
  onSelectNode: (id: string) => void;
  onSelectIssue: (i: Issue) => void;
  onOpenRun: (r: WorkflowRun) => void;
}) {
  const at = useAT();
  const errors = issues.filter((i) => i.level === 'error').length;
  return (
    <div className="ag-bottom" data-testid="ag-bottom">
      <Tabs<BottomTab>
        label={at('bottom.log')}
        value={tab}
        onChange={onTab}
        items={[
          { id: 'log', label: at('bottom.log') },
          { id: 'io', label: at('bottom.io') },
          { id: 'history', label: at('bottom.history'), badge: runs.length || undefined },
          { id: 'diagnostics', label: at('bottom.diagnostics'), badge: issues.length ? errors || issues.length : undefined },
        ]}
      />
      <div className="ag-bottom__body">
        {tab === 'log' && <RunLog run={run} wf={wf} onSelectNode={onSelectNode} />}
        {tab === 'io' && <IoViewer run={run} wf={wf} nodeId={selected} />}
        {tab === 'history' && <RunHistory runs={runs} activeId={run?.id ?? null} onOpen={onOpenRun} />}
        {tab === 'diagnostics' && <Diagnostics issues={issues} onSelect={onSelectIssue} />}
      </div>
    </div>
  );
}
