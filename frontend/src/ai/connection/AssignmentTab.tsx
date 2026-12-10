/** Вкладка «Назначение»: функция → профиль/модель/t° (наследование и переопределение) и политика резерва проекта. */
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { Chip, IconButton, Input, Note, NumberInput, SegmentedControl, Select, Switch, ConnKindBadge } from '../../ds';
import type { FallbackPolicy, ProjectAiPolicy } from '../../api/types';
import { useAiT } from '../i18n';
import type { AiProfileX } from '../aiApi';
import { effectiveAssignment, type AssignmentRow } from './model';

export interface AssignmentTabProps {
  rows: AssignmentRow[];
  onRows: (r: AssignmentRow[]) => void;
  profiles: AiProfileX[];
  activeId: string | null | undefined;
  pid: string | null;
  policy: ProjectAiPolicy | null;
  onPolicy: (p: ProjectAiPolicy) => void;
  policyLoading: boolean;
}

export function AssignmentTab({ rows, onRows, profiles, activeId, pid, policy, onPolicy, policyLoading }: AssignmentTabProps) {
  const tr = useAiT();
  const update = (i: number, patch: Partial<AssignmentRow>) => onRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const profileOptions = [
    { value: '', label: tr('assign.inherit') },
    ...profiles.map((p) => ({ value: p.id, label: `${p.name} · ${p.provider}` })),
  ];
  return (
    <div className="ai-form" data-testid="aicm-tab-assign">
      <p className="ai-small ai-muted">{tr('assign.intro')}</p>
      <div className="bc-table-wrap">
        <table className="bc-table ai-assign" aria-label={tr('assign.table')}>
          <thead>
            <tr>
              <th scope="col">{tr('assign.col.feature')}</th>
              <th scope="col">{tr('assign.col.profile')}</th>
              <th scope="col">{tr('assign.col.model')}</th>
              <th scope="col">t°</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              const eff = effectiveAssignment(r, profiles, activeId, policy?.profile_id);
              return (
                <tr key={r.feature} data-testid={`assign-${r.feature}`}>
                  <td>
                    <div>{tr(`feature.${r.feature}`)}</div>
                    <div className="ai-small ai-muted ai-mono">{r.feature}</div>
                  </td>
                  <td style={{ minWidth: 180 }}>
                    <Select aria-label={tr('assign.col.profile')} value={r.profile_id} options={profileOptions} onChange={(v) => update(i, { profile_id: v })} />
                    {eff.inheritedProfile && <div className="ai-small ai-muted">→ {eff.profile ? eff.profile.name : tr('assign.none')}</div>}
                  </td>
                  <td>
                    <Input size="sm" aria-label={tr('assign.col.model')} value={r.model} placeholder={eff.model || '—'} onChange={(e) => update(i, { model: e.target.value })} />
                    {eff.inheritedModel && <div className="ai-small ai-muted">{tr('assign.inherited')}</div>}
                  </td>
                  <td style={{ width: 90 }}>
                    <NumberInput size="sm" aria-label="t°" value={r.temperature} min={0} max={2} step={0.1} placeholder={String(eff.temperature)} onChange={(v) => update(i, { temperature: v })} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="ai-small ai-muted">{tr('assign.agentsNote')}</p>

      <section className="ai-fieldset" aria-label={tr('policy.title')} data-testid="aicm-policy">
        <h3 className="ai-h3">{tr('policy.title')}</h3>
        {!pid ? (
          <Note>{tr('policy.noProject')}</Note>
        ) : policyLoading || !policy ? (
          <p className="ai-small ai-muted">{tr('common.loading')}</p>
        ) : (
          <PolicyEditor policy={policy} onPolicy={onPolicy} profiles={profiles} activeId={activeId} pid={pid} />
        )}
      </section>
    </div>
  );
}

function PolicyEditor({ policy, onPolicy, profiles, activeId, pid }: { policy: ProjectAiPolicy; onPolicy: (p: ProjectAiPolicy) => void; profiles: AiProfileX[]; activeId: string | null | undefined; pid: string }) {
  const tr = useAiT();
  const chain = policy.fallback_chain;
  const main = profiles.find((p) => p.id === (policy.profile_id || activeId));
  const move = (i: number, d: -1 | 1) => {
    const next = [...chain];
    const j = i + d;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    onPolicy({ ...policy, fallback_chain: next });
  };
  const available = profiles.filter((p) => !chain.includes(p.id) && p.id !== main?.id);
  return (
    <div className="ai-form">
      <p className="ai-small">{tr('policy.project', { pid })}</p>
      <SegmentedControl<FallbackPolicy>
        label={tr('policy.title')}
        value={policy.fallback}
        onChange={(v) => onPolicy({ ...policy, fallback: v })}
        options={[
          { value: 'deny', label: tr('policy.deny') },
          { value: 'ask', label: tr('policy.ask') },
          { value: 'allow', label: tr('policy.allow') },
        ]}
      />
      <p className="ai-small ai-muted" data-testid="policy-desc">{tr(`policy.desc.${policy.fallback}`)}</p>
      <div>
        <div className="ai-small ai-label">{tr('policy.chain')}</div>
        <ol className="ai-chain" data-testid="policy-chain">
          <li>
            <strong>{main ? main.name : tr('assign.none')}</strong>
            {main && <ConnKindBadge kind={main.kind} />}
            <span className="ai-small ai-muted">{tr('policy.primary')}</span>
          </li>
          {chain.map((id, i) => {
            const p = profiles.find((x) => x.id === id);
            return (
              <li key={id}>
                <span aria-hidden="true">→</span>
                <strong>{p ? p.name : id}</strong>
                {p && <ConnKindBadge kind={p.kind} />}
                <IconButton icon={ArrowUp} size="sm" label={tr('policy.up')} onClick={() => move(i, -1)} disabled={i === 0} />
                <IconButton icon={ArrowDown} size="sm" label={tr('policy.down')} onClick={() => move(i, 1)} disabled={i === chain.length - 1} />
                <IconButton icon={X} size="sm" label={tr('policy.remove')} onClick={() => onPolicy({ ...policy, fallback_chain: chain.filter((x) => x !== id) })} />
              </li>
            );
          })}
        </ol>
        {available.length > 0 && chain.length < 10 && (
          <Select
            aria-label={tr('policy.add')}
            value={null}
            placeholder={tr('policy.add')}
            options={available.map((p) => ({ value: p.id, label: `${p.name} · ${tr(`kind.${p.kind}`)}` }))}
            onChange={(v) => onPolicy({ ...policy, fallback_chain: [...chain, v] })}
          />
        )}
      </div>
      {policy.fallback === 'allow' && <Note tone="warn">{tr('policy.allowWarn')}</Note>}
      <Switch
        checked={policy.external_consent_given}
        onChange={(v) => onPolicy({ ...policy, external_consent_given: v })}
        label={tr('policy.consent')}
      />
      <div>
        <div className="ai-small ai-label">{tr('policy.neverSend')}</div>
        <div className="ai-row ai-row--wrap">
          {policy.never_send.map((p) => (
            <Chip key={p}>{p}</Chip>
          ))}
        </div>
        <p className="ai-small ai-muted">{tr('policy.neverSendNote')}</p>
      </div>
      <p className="ai-small ai-muted">{tr('policy.review')}</p>
    </div>
  );
}
