/** NodeInspector (форма по config_schema, выбор модели для LLM) и PermissionMatrix с лимитами. */
import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Map as MapIcon, PlugZap, Trash2 } from 'lucide-react';
import { Banner, Button, Checkbox, Field, Input, Note, NumberInput, Select, StatusDot, Switch, TextArea } from '../../ds';
import { api } from '../../api/api';
import type { AiProfile } from '../../api/types';
import { openAiConnectionManager } from '../../shell/events';
import type { AiAvailability, Issue, JsonSchema, NodeState, NodeTypeSpec, Port, WfNode, Workflow } from './types';
import { NODE_TONE, unavailableRequirement, type SpecMap } from './model';
import { typeLabel, useAT } from './i18n';

/* -------------------------------------------------------------- JSON-поле */

export function JsonField({ label, value, onChange, hint, testId }: { label: string; value: unknown; onChange: (v: unknown) => void; hint?: string; testId?: string }) {
  const at = useAT();
  const serialized = value === undefined ? '' : JSON.stringify(value, null, 2);
  const [text, setText] = useState(serialized);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setText(serialized);
    setError(null);
  }, [serialized]);
  return (
    <TextArea
      label={label}
      hint={hint ?? at('inspector.jsonHint')}
      error={error ?? undefined}
      className="ag-mono"
      rows={Math.min(10, Math.max(2, text.split('\n').length))}
      value={text}
      data-testid={testId}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (!t.trim()) {
          setError(null);
          onChange(undefined);
          return;
        }
        try {
          onChange(JSON.parse(t));
          setError(null);
        } catch {
          setError(at('inspector.jsonInvalid'));
        }
      }}
    />
  );
}

const LONG_TEXT = new Set(['template', 'code', 'system', 'message']);

/** Поле конфигурации по схеме свойства. */
export function SchemaField({ name, schema, required, value, onChange }: { name: string; schema: JsonSchema; required: boolean; value: unknown; onChange: (v: unknown) => void }) {
  const at = useAT();
  const label = `${name}${required ? ` (${at('inspector.required')})` : ''}`;
  const tid = `ag-cfg-${name}`;
  if (Array.isArray(schema.enum)) {
    const opts = schema.enum.map((v) => ({ value: String(v), label: String(v) }));
    return (
      <Field label={label}>
        <Select value={value === undefined ? null : String(value)} options={opts} onChange={(v) => onChange(v)} aria-label={name} id={tid} />
      </Field>
    );
  }
  if (schema.type === 'boolean') {
    return <Checkbox checked={!!value} onChange={(v) => onChange(v)} label={label} data-testid={tid} />;
  }
  if (schema.type === 'integer' || schema.type === 'number') {
    return (
      <NumberInput
        label={label}
        value={typeof value === 'number' ? value : null}
        min={schema.minimum}
        max={schema.maximum}
        step={schema.type === 'integer' ? 1 : 0.1}
        onChange={(v) => onChange(v === null ? undefined : v)}
        data-testid={tid}
      />
    );
  }
  if (schema.type === 'string') {
    if (LONG_TEXT.has(name)) {
      return (
        <TextArea
          label={label}
          className={name === 'code' || name === 'template' ? 'ag-mono' : undefined}
          rows={name === 'code' ? 10 : 4}
          value={typeof value === 'string' ? value : ''}
          onChange={(e) => onChange(e.target.value)}
          data-testid={tid}
        />
      );
    }
    return <Input label={label} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value)} data-testid={tid} />;
  }
  if (schema.type === 'array' && schema.items?.type === 'string') {
    const lines = Array.isArray(value) ? value.map(String).join('\n') : '';
    return (
      <TextArea
        label={label}
        hint={at('inspector.listHint')}
        className="ag-mono"
        rows={3}
        value={lines}
        onChange={(e) => onChange(e.target.value.split('\n').map((s) => s.trim()).filter(Boolean))}
        data-testid={tid}
      />
    );
  }
  return <JsonField label={label} value={value} onChange={onChange} testId={tid} />;
}

/* -------------------------------------------------------- модель для LLM */

function LlmModelPicker({ node, onConfig, ai }: { node: WfNode; onConfig: (k: string, v: unknown) => void; ai: AiAvailability }) {
  const at = useAT();
  const profiles = useQuery({ queryKey: ['ai', 'profiles'], queryFn: ({ signal }) => api.aiProfiles(signal), staleTime: 30_000 });
  const profileId = typeof node.config.profile_id === 'string' ? node.config.profile_id : '';
  const list: AiProfile[] = profiles.data ?? [];
  const effective = profileId || list[0]?.id || '';
  const models = useQuery({
    queryKey: ['ai', 'profiles', effective, 'models'],
    queryFn: ({ signal }) => api.aiModels(effective, false, signal),
    enabled: !!effective,
    retry: false,
    staleTime: 60_000,
  });
  const model = typeof node.config.model === 'string' ? node.config.model : '';
  const modelOptions = [
    { value: '', label: at('inspector.modelDefault') },
    ...(models.data?.models ?? []).map((m) => ({ value: m.id, label: m.name ? `${m.name} (${m.id})` : m.id })),
  ];
  if (model && !modelOptions.some((o) => o.value === model)) modelOptions.push({ value: model, label: model });
  return (
    <div className="ag-stack" data-testid="ag-llm-picker">
      {!ai.ready && (
        <Banner
          kind="warn"
          title={at('inspector.aiMissing')}
          actions={
            <Button size="sm" icon={PlugZap} onClick={() => openAiConnectionManager()} data-testid="ag-connect-ai">
              {at('inspector.connectAi')}
            </Button>
          }
        >
          {ai.reason}
        </Banner>
      )}
      <Field label={at('inspector.profile')}>
        <Select
          value={profileId}
          options={[{ value: '', label: at('inspector.profileDefault') }, ...list.map((p) => ({ value: p.id, label: `${p.name} · ${p.default_model || p.provider}` }))]}
          onChange={(v) => onConfig('profile_id', v || undefined)}
          aria-label={at('inspector.profile')}
        />
      </Field>
      {models.isError || !effective ? (
        <Input label={at('inspector.model')} hint={effective ? at('inspector.modelsFailed') : undefined} value={model} onChange={(e) => onConfig('model', e.target.value || undefined)} />
      ) : (
        <Field label={at('inspector.model')} hint={models.isLoading ? at('inspector.modelsLoading') : undefined}>
          <Select value={model} options={modelOptions} searchable onChange={(v) => onConfig('model', v || undefined)} aria-label={at('inspector.model')} />
        </Field>
      )}
    </div>
  );
}

/* ------------------------------------------------------------ инспектор */

function PortList({ title, ports }: { title: string; ports: Port[] }) {
  if (!ports.length) return null;
  return (
    <div className="ag-kv">
      <div className="ag-kicker">{title}</div>
      {ports.map((p) => (
        <div key={p.name} className="ag-kv__row ag-mono">
          {p.name}: <span className={`ag-ptype ag-ptype--${p.type}`}>{p.type}</span>
        </div>
      ))}
    </div>
  );
}

export function NodeInspector({
  node,
  spec,
  specs,
  inputs,
  outputs,
  issues,
  state,
  ai,
  onChange,
  onDelete,
  onShowOnMap,
}: {
  node: WfNode | null;
  spec?: NodeTypeSpec;
  specs: SpecMap;
  inputs: Port[];
  outputs: Port[];
  issues: Issue[];
  state?: NodeState;
  ai: AiAvailability;
  onChange: (patch: Partial<WfNode>) => void;
  onDelete: () => void;
  onShowOnMap: () => void;
}) {
  const at = useAT();
  if (!node) return <div className="ag-muted ag-pad">{at('inspector.none')}</div>;
  const props = spec?.config_schema.properties ?? {};
  const required = new Set(spec?.config_schema.required ?? []);
  const unavailable = unavailableRequirement(node, specs, ai);
  const setConfig = (k: string, v: unknown) => {
    const config = { ...node.config };
    if (v === undefined) delete config[k];
    else config[k] = v;
    onChange({ config });
  };
  const keys = Object.keys(props).filter((k) => !(node.type === 'LLM' && (k === 'model' || k === 'profile_id')));
  return (
    <div className="ag-inspector ag-stack" data-testid="ag-inspector">
      <div className="ag-inspector__head">
        <span className="ag-node__type" title={node.type}>{typeLabel(at, node.type)}</span>
        {state && (
          <StatusDot status={NODE_TONE[state.status]}>{at(`status.${state.status}`)}</StatusDot>
        )}
      </div>
      {spec?.description && <div className="ag-muted">{spec.description}</div>}
      {state?.status === 'blocked' && (
        <Banner
          kind="warn"
          title={at('blocked.title', { node: node.id })}
          actions={
            unavailable || node.type === 'LLM' ? (
              <Button size="sm" icon={PlugZap} onClick={() => openAiConnectionManager()}>
                {at('inspector.connectAi')}
              </Button>
            ) : undefined
          }
        >
          {state.error}
        </Banner>
      )}
      <Input label={at('inspector.id')} value={node.id} readOnly className="ag-mono" />
      <Input label={at('inspector.title')} sans value={node.title ?? ''} onChange={(e) => onChange({ title: e.target.value })} data-testid="ag-node-title" />
      <div className="ag-row2">
        <PortList title={at('inspector.inputs')} ports={inputs} />
        <PortList title={at('inspector.outputs')} ports={outputs} />
      </div>
      {issues.length > 0 && (
        <div className="ag-stack" data-testid="ag-node-issues">
          <div className="ag-kicker">{at('inspector.issues')}</div>
          {issues.map((i, n) => (
            <div key={n} className={`ag-issue ag-issue--${i.level}`}>
              <span className="ag-mono">{i.code}</span> {i.message}
            </div>
          ))}
        </div>
      )}
      {node.type === 'LLM' && <LlmModelPicker node={node} onConfig={setConfig} ai={ai} />}
      {keys.length > 0 && <div className="ag-kicker">{at('inspector.config')}</div>}
      {keys.map((k) => (
        <SchemaField key={`${node.id}:${k}`} name={k} schema={props[k]} required={required.has(k)} value={node.config[k]} onChange={(v) => setConfig(k, v)} />
      ))}
      <div className="ag-row-actions">
        <Button size="sm" variant="ghost" icon={MapIcon} onClick={onShowOnMap}>
          {at('inspector.upg')}
        </Button>
        <Button size="sm" variant="danger" icon={Trash2} onClick={onDelete} data-testid="ag-delete-node">
          {at('inspector.deleteNode')}
        </Button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------- PermissionMatrix */

export function PermissionMatrix({ wf, specs, onChange }: { wf: Workflow; specs: SpecMap; onChange: (wf: Workflow) => void }) {
  const at = useAT();
  const toolEnum = (specs.Tool?.config_schema.properties?.tool?.enum ?? []) as string[];
  const usage = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const n of wf.nodes) {
      if (n.type === 'Tool' && typeof n.config.tool === 'string') m.set(n.config.tool, [...(m.get(n.config.tool) ?? []), n.id]);
    }
    return m;
  }, [wf.nodes]);
  const tools = Array.from(new Set([...toolEnum, ...wf.permissions.tools, ...usage.keys()]));
  const llmNodes = wf.nodes.filter((n) => n.type === 'LLM').map((n) => n.id);
  const codeNodes = wf.nodes.filter((n) => n.type === 'Restricted Code').map((n) => n.id);
  const apiNodes = wf.nodes.filter((n) => n.type === 'API Request').map((n) => n.id);
  const perms = wf.permissions;
  const set = (patch: Partial<Workflow['permissions']>) => onChange({ ...wf, permissions: { ...perms, ...patch } });
  const setLimit = (patch: Partial<Workflow['limits']>) => onChange({ ...wf, limits: { ...wf.limits, ...patch } });
  const [hosts, setHosts] = useState(perms.api_hosts.join('\n'));
  useEffect(() => setHosts(perms.api_hosts.join('\n')), [perms.api_hosts]);
  return (
    <div className="ag-stack ag-perms" data-testid="ag-perms">
      <div className="ag-kicker">{at('perms.title')}</div>
      <table className="ag-matrix">
        <thead>
          <tr>
            <th>{at('perms.tools')}</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {tools.map((tool) => {
            const used = usage.get(tool) ?? [];
            const allowed = perms.tools.includes(tool);
            const missing = used.length > 0 && !allowed;
            return (
              <tr key={tool} className={missing ? 'is-missing' : undefined}>
                <td>
                  <Checkbox
                    checked={allowed}
                    onChange={(v) => set({ tools: v ? [...perms.tools, tool] : perms.tools.filter((x) => x !== tool) })}
                    label={<span className="ag-mono">{tool}</span>}
                    data-testid={`ag-perm-tool-${tool}`}
                  />
                </td>
                <td className="ag-muted">
                  {used.length ? at('perms.usedBy', { nodes: used.join(', ') }) : at('perms.unused')}
                  {missing && <span className="ag-tone--err"> · {at('perms.required', { node: used[0] })}</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <TextArea
        label={at('perms.apiHosts')}
        hint={apiNodes.length ? `${at('perms.apiHostsHint')} · ${apiNodes.join(', ')}` : at('perms.apiHostsHint')}
        className="ag-mono"
        rows={3}
        value={hosts}
        onChange={(e) => {
          setHosts(e.target.value);
          set({ api_hosts: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) });
        }}
        data-testid="ag-perm-hosts"
      />
      <div className="ag-perm-row">
        <Switch checked={perms.allow_llm} onChange={(v) => set({ allow_llm: v })} label={at('perms.allowLlm')} />
        <span className="ag-muted">{at('perms.allowLlmHint')}{llmNodes.length && !perms.allow_llm ? <span className="ag-tone--err"> · {at('perms.required', { node: llmNodes[0] })}</span> : null}</span>
      </div>
      <div className="ag-perm-row">
        <Switch checked={perms.allow_restricted_code} onChange={(v) => set({ allow_restricted_code: v })} label={at('perms.allowCode')} />
        <span className="ag-muted">{at('perms.allowCodeHint')}{codeNodes.length && !perms.allow_restricted_code ? <span className="ag-tone--err"> · {at('perms.required', { node: codeNodes[0] })}</span> : null}</span>
      </div>
      <div className="ag-perm-row">
        <Switch checked={!!perms.allow_http_localhost} onChange={(v) => set({ allow_http_localhost: v })} label={at('perms.allowHttpLocalhost')} />
      </div>
      <div className="ag-kicker">{at('perms.limits')}</div>
      <div className="ag-row3">
        <NumberInput label={at('perms.maxSteps')} value={wf.limits.max_steps} min={1} max={10000} onChange={(v) => setLimit({ max_steps: v ?? 100 })} />
        <NumberInput label={at('perms.timeout')} value={wf.limits.timeout_s} min={1} max={600} onChange={(v) => setLimit({ timeout_s: v ?? 30 })} />
        <NumberInput label={at('perms.maxLlm')} value={wf.limits.max_llm_calls} min={0} max={100} onChange={(v) => setLimit({ max_llm_calls: v ?? 0 })} />
      </div>
      {!llmNodes.length && !codeNodes.length && !apiNodes.length && !usage.size && <Note>{at('perms.unused')}</Note>}
    </div>
  );
}
