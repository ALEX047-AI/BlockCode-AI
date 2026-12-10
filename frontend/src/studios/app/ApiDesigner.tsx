/**
 * API Designer: RouteList, RouteEditor (метод, путь, параметры, модели запроса/ответа, коды ошибок,
 * обработчик crud/service), SchemaView, просмотр /app/openapi, TryIt (только для запущенного
 * экспортированного приложения — иначе неактивно с причиной).
 */
import { lazy, Suspense, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download, Plus, RefreshCw, Send, Trash2, Wand2 } from 'lucide-react';
import { Banner, Button, Checkbox, Field, IconButton, Input, NumberInput, Select, SkeletonRows, Tabs, TextArea } from '../../ds';
import { CRUD_OPS, FIELD_TYPES, HTTP_METHODS, type AppModel, type Route } from './types';
import { addRoute, isApiPath, issuesFor, modelNames, pathParams, removeRoute, syncPathParams, uiNodesCallingRoute, updateRoute } from './model';
import { useAppBuilder } from './store';
import { appApi } from './api';
import { usePT } from './i18n';
import { IssueList, PaneTitle } from './parts';

const CodeView = lazy(() => import('./CodeView'));

export function RouteList() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  return (
    <div className="ab-list" data-testid="ab-routes">
      <PaneTitle
        actions={
          <IconButton
            size="sm"
            icon={Plus}
            label={pt('api.add')}
            onClick={() => {
              const r = addRoute(model);
              s.set({ model: r.model, route: r.id });
            }}
            data-testid="ab-route-add"
          />
        }
      >
        {pt('api.routes')}
      </PaneTitle>
      {model.api.routes.map((r) => (
        <button key={r.id} type="button" className={`ab-list__item ab-route${s.route === r.id ? ' is-on' : ''}`} onClick={() => s.set({ route: r.id })} data-testid={`ab-route-${r.id}`}>
          <span className={`ab-method ab-method--${r.method.toLowerCase()}`}>{r.method}</span>
          <span className="ab-mono ab-route__path">{r.path}</span>
          {issuesFor(s.serverIssues, `api.${r.id}`).length > 0 && <span className="ab-tone--err">●</span>}
          {r.summary && <span className="ab-muted ab-route__sum">{r.summary}</span>}
        </button>
      ))}
      <PaneTitle>{pt('api.models')}</PaneTitle>
      {modelNames(model).map((n) => (
        <div key={n} className="ab-list__item ab-mono ab-muted">
          {n}
        </div>
      ))}
    </div>
  );
}

/** JSON-схема модели (сущность, *Create, list[...]) — для SchemaView. */
export function schemaOf(model: AppModel, name: string | null | undefined): Record<string, string> | null {
  if (!name) return null;
  const list = name.startsWith('list[') && name.endsWith(']');
  const inner = list ? name.slice(5, -1) : name;
  const create = inner.endsWith('Create');
  const ent = model.db.entities.find((e) => e.name === (create ? inner.slice(0, -6) : inner));
  if (!ent) return null;
  const out: Record<string, string> = {};
  for (const f of ent.fields) {
    if (create && (f.primary_key || f.default === 'now')) continue;
    out[f.name] = `${f.type}${f.nullable ? ' | null' : ''}${f.primary_key ? ' (PK)' : ''}`;
  }
  return list ? { '[]': JSON.stringify(out) } : out;
}

function SchemaBlock({ title, model, name }: { title: string; model: AppModel; name?: string | null }) {
  const schema = schemaOf(model, name);
  return (
    <div className="ab-schema">
      <div className="ab-kicker">
        {title} · <span className="ab-mono">{name || '—'}</span>
      </div>
      {schema ? (
        <pre className="ab-code">
          {'{\n'}
          {Object.entries(schema)
            .map(([k, v]) => `  "${k}": ${v}`)
            .join(',\n')}
          {'\n}'}
        </pre>
      ) : (
        <div className="ab-muted">—</div>
      )}
    </div>
  );
}

function RouteForm({ route, model }: { route: Route; model: AppModel }) {
  const pt = usePT();
  const s = useAppBuilder();
  const patch = (p: Partial<Route>) => s.update((m) => updateRoute(m, route.id, p));
  const models = [{ value: '', label: pt('api.noModel') }, ...modelNames(model).flatMap((n) => [{ value: n, label: n }, { value: `list[${n}]`, label: `list[${n}]` }])];
  const inPath = pathParams(route.path);
  const fnOptions = model.backend.services.flatMap((svc) => svc.functions.map((f) => ({ value: `${svc.id}.${f.id}`, label: `${svc.name}.${f.name}` })));
  return (
    <div className="ab-stack" data-testid="ab-route-editor">
      <IssueList issues={issuesFor(s.serverIssues, `api.${route.id}`)} />
      <div className="ab-inline">
        <Field label={pt('api.method')}>
          <Select value={route.method} options={HTTP_METHODS.map((m) => ({ value: m, label: m }))} onChange={(v) => patch({ method: v })} aria-label={pt('api.method')} id="ab-route-method" />
        </Field>
        <Input label={pt('api.path')} className="ab-mono" value={route.path} error={isApiPath(route.path) ? undefined : '/api/…'} onChange={(e) => patch({ path: e.target.value })} data-testid="ab-route-path" />
      </div>
      <div className="ab-inline">
        <Input label={pt('api.id')} className="ab-mono" value={route.id} readOnly />
        <Input label={pt('api.summary')} sans value={route.summary} onChange={(e) => patch({ summary: e.target.value })} />
      </div>
      <div className="ab-kicker">{pt('api.params')}</div>
      <table className="ab-table">
        <thead>
          <tr>
            <th>{pt('api.paramName')}</th>
            <th>{pt('api.paramIn')}</th>
            <th>{pt('api.paramType')}</th>
            <th>{pt('api.paramReq')}</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody>
          {route.params.map((p, i) => {
            const set = (q: Partial<typeof p>) => patch({ params: route.params.map((x, j) => (j === i ? { ...x, ...q } : x)) });
            return (
              <tr key={i} className={p.location === 'path' && !inPath.includes(p.name) ? 'is-bad' : undefined}>
                <td>
                  <Input size="sm" className="ab-mono" value={p.name} aria-label={pt('api.paramName')} onChange={(e) => set({ name: e.target.value })} />
                </td>
                <td>
                  <Select value={p.location} options={[{ value: 'path', label: 'path' }, { value: 'query', label: 'query' }]} onChange={(v) => set({ location: v as 'path' | 'query' })} aria-label={pt('api.paramIn')} />
                </td>
                <td>
                  <Select value={p.type} options={FIELD_TYPES.map((t) => ({ value: t, label: t }))} onChange={(v) => set({ type: v })} aria-label={pt('api.paramType')} />
                </td>
                <td>
                  <Checkbox checked={p.location === 'path' ? true : p.required} disabled={p.location === 'path'} onChange={(v) => set({ required: v })} label="" aria-label={pt('api.paramReq')} />
                </td>
                <td>
                  <IconButton size="sm" icon={Trash2} label={pt('actions.remove')} onClick={() => patch({ params: route.params.filter((_, j) => j !== i) })} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="ab-inline">
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => patch({ params: [...route.params, { name: `q${route.params.length + 1}`, location: 'query', type: 'text', required: false }] })}>
          {pt('api.addParam')}
        </Button>
        <Button size="sm" variant="ghost" icon={Wand2} disabled={!inPath.length} onClick={() => s.update((m) => updateRoute(m, route.id, syncPathParams(route)))} data-testid="ab-route-sync">
          {pt('api.syncParams')}
        </Button>
      </div>
      <div className="ab-inline">
        <Field label={pt('api.request')}>
          <Select value={route.request_model ?? ''} options={models} onChange={(v) => patch({ request_model: v || null })} aria-label={pt('api.request')} />
        </Field>
        <Field label={pt('api.response')}>
          <Select value={route.response_model ?? ''} options={models} onChange={(v) => patch({ response_model: v || null })} aria-label={pt('api.response')} />
        </Field>
      </div>
      <div className="ab-kicker">{pt('api.errors')}</div>
      {route.errors.map((e, i) => (
        <div key={i} className="ab-inline">
          <NumberInput size="sm" value={e.status} min={400} max={599} aria-label="status" onChange={(v) => patch({ errors: route.errors.map((x, j) => (j === i ? { ...x, status: v ?? 400 } : x)) })} />
          <Input size="sm" sans value={e.description} aria-label={pt('api.summary')} onChange={(ev) => patch({ errors: route.errors.map((x, j) => (j === i ? { ...x, description: ev.target.value } : x)) })} />
          <IconButton size="sm" icon={Trash2} label={pt('actions.remove')} onClick={() => patch({ errors: route.errors.filter((_, j) => j !== i) })} />
        </div>
      ))}
      <Button size="sm" variant="ghost" icon={Plus} onClick={() => patch({ errors: [...route.errors, { status: 400, description: '' }] })}>
        {pt('api.addError')}
      </Button>
      <div className="ab-kicker">{pt('api.handler')}</div>
      <div className="ab-inline">
        <Field label={pt('api.handlerKind')}>
          <Select
            value={route.handler.kind}
            options={[{ value: 'crud', label: pt('api.crud') }, { value: 'service', label: pt('api.service') }]}
            onChange={(v) =>
              patch({
                handler:
                  v === 'crud'
                    ? { kind: 'crud', entity: model.db.entities[0]?.id ?? null, op: 'list' }
                    : { kind: 'service', service_id: model.backend.services[0]?.id ?? null, function_id: model.backend.services[0]?.functions[0]?.id ?? null },
              })
            }
            aria-label={pt('api.handlerKind')}
          />
        </Field>
        {route.handler.kind === 'crud' ? (
          <>
            <Field label={pt('api.entity')}>
              <Select value={route.handler.entity ?? null} options={model.db.entities.map((e) => ({ value: e.id, label: `${e.name} (${e.table})` }))} onChange={(v) => patch({ handler: { ...route.handler, entity: v } })} aria-label={pt('api.entity')} />
            </Field>
            <Field label={pt('api.op')}>
              <Select value={route.handler.op ?? null} options={CRUD_OPS.map((o) => ({ value: o, label: o }))} onChange={(v) => patch({ handler: { ...route.handler, op: v } })} aria-label={pt('api.op')} />
            </Field>
          </>
        ) : (
          <Field label={pt('api.fn')}>
            <Select
              value={route.handler.service_id && route.handler.function_id ? `${route.handler.service_id}.${route.handler.function_id}` : null}
              options={fnOptions}
              onChange={(v) => {
                const [sid, fid] = v.split('.');
                patch({ handler: { kind: 'service', service_id: sid, function_id: fid } });
              }}
              aria-label={pt('api.fn')}
            />
          </Field>
        )}
      </div>
      <div className="ab-row-actions">
        <Button size="sm" variant="danger" icon={Trash2} onClick={() => s.set({ model: removeRoute(model, route.id), route: null })}>
          {pt('api.remove')}
        </Button>
      </div>
    </div>
  );
}

function OpenApiView() {
  const pt = usePT();
  const s = useAppBuilder();
  const q = useQuery({
    queryKey: ['app', s.pid, 'openapi', JSON.stringify(s.saved)],
    queryFn: async ({ signal }) => {
      await s.ctl?.ensureSaved();
      return appApi.openapi(s.pid!, signal);
    },
    enabled: !!s.pid,
  });
  if (q.isLoading) return <SkeletonRows rows={8} />;
  if (q.error) return <Banner kind="err">{String((q.error as Error).message)}</Banner>;
  const text = JSON.stringify(q.data, null, 2);
  return (
    <div className="ab-openapi" data-testid="ab-openapi">
      <div className="ab-canvas__bar">
        <span className="ab-mono ab-muted">openapi.json</span>
        <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => void q.refetch()}>
          {pt('preview.refresh')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          icon={Download}
          onClick={() => {
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            const a = document.createElement('a');
            a.href = url;
            a.download = 'openapi.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
          }}
        >
          {pt('api.downloadOpenapi')}
        </Button>
      </div>
      <div className="ab-monaco">
        <Suspense fallback={<SkeletonRows rows={8} />}>
          <CodeView path="openapi.json" value={text} language="json" />
        </Suspense>
      </div>
    </div>
  );
}

export function ApiCanvas() {
  const pt = usePT();
  const s = useAppBuilder();
  const [tab, setTab] = useState<'route' | 'schema' | 'openapi'>('route');
  const model = s.model!;
  const route = model.api.routes.find((r) => r.id === s.route) ?? null;
  return (
    <div className="ab-canvas" data-testid="ab-api">
      <Tabs<'route' | 'schema' | 'openapi'>
        label={pt('api.routes')}
        value={tab}
        onChange={setTab}
        items={[
          { id: 'route', label: route ? `${route.method} ${route.path}` : pt('api.routes') },
          { id: 'schema', label: pt('api.schema') },
          { id: 'openapi', label: pt('api.openapi') },
        ]}
      />
      <div className="ab-scroll ab-pad">
        {tab === 'route' && (route ? <RouteForm route={route} model={model} /> : <div className="ab-muted">{pt('api.none')}</div>)}
        {tab === 'schema' &&
          (route ? (
            <div className="ab-stack">
              <SchemaBlock title={pt('api.request')} model={model} name={route.request_model} />
              <SchemaBlock title={pt('api.response')} model={model} name={route.response_model} />
              {route.errors.map((e) => (
                <div key={e.status} className="ab-mono ab-muted">
                  {e.status} · {e.description}
                </div>
              ))}
            </div>
          ) : (
            <div className="ab-muted">{pt('api.none')}</div>
          ))}
        {tab === 'openapi' && <OpenApiView />}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- TryIt */

export function TryIt() {
  const pt = usePT();
  const s = useAppBuilder();
  const model = s.model!;
  const route = model.api.routes.find((r) => r.id === s.route) ?? null;
  const [base, setBase] = useState('http://localhost:8000');
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [checking, setChecking] = useState(false);
  const [body, setBody] = useState('{}');
  const [result, setResult] = useState<string | null>(null);
  const check = async () => {
    setChecking(true);
    try {
      const res = await fetch(`${base.replace(/\/$/, '')}/api/health`, { method: 'GET' });
      setReachable(res.ok || res.status < 500);
    } catch {
      setReachable(false);
    } finally {
      setChecking(false);
    }
  };
  const send = async () => {
    if (!route) return;
    try {
      const url = base.replace(/\/$/, '') + route.path;
      const init: RequestInit = { method: route.method, headers: { Accept: 'application/json' } };
      if (route.method !== 'GET' && route.method !== 'DELETE') {
        init.body = body;
        init.headers = { ...init.headers, 'Content-Type': 'application/json' };
      }
      const t0 = performance.now();
      const res = await fetch(url, init);
      const text = await res.text();
      setResult(`${res.status} · ${Math.round(performance.now() - t0)} мс\n${text}`);
    } catch (e) {
      setReachable(false);
      setResult(String(e));
    }
  };
  const callers = route ? uiNodesCallingRoute(model, route.id) : [];
  return (
    <div className="ab-pad ab-stack" data-testid="ab-tryit">
      <PaneTitle>{pt('api.tryIt')}</PaneTitle>
      {reachable !== true && <Banner kind={reachable === false ? 'warn' : 'info'}>{reachable === false ? pt('api.tryUnreachable', { url: base }) : pt('api.tryItDisabled')}</Banner>}
      {reachable === true && <Banner kind="ok">{pt('api.tryReachable', { url: base })}</Banner>}
      <Input label={pt('api.tryBase')} className="ab-mono" value={base} onChange={(e) => { setBase(e.target.value); setReachable(null); }} />
      <Button size="sm" icon={RefreshCw} loading={checking} onClick={() => void check()} data-testid="ab-try-check">
        {pt('api.tryCheck')}
      </Button>
      {route && route.method !== 'GET' && route.method !== 'DELETE' && <TextArea label={pt('api.tryBody')} rows={3} className="ab-mono" value={body} onChange={(e) => setBody(e.target.value)} disabled={reachable !== true} />}
      <Button size="sm" variant="primary" icon={Send} disabled={!route || reachable !== true} disabledReason={reachable !== true ? pt('api.tryItDisabled') : undefined} onClick={() => void send()} data-testid="ab-try-send">
        {pt('api.trySend')}
      </Button>
      {result && <pre className="ab-code">{result}</pre>}
      {route && <div className="ab-muted">{callers.length ? pt('api.usedByUi', { nodes: callers.join(', ') }) : pt('api.notUsedByUi')}</div>}
    </div>
  );
}
