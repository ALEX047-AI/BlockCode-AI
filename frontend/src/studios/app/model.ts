/**
 * Чистая логика App Builder: дерево UI (добавить/вложить/удалить/переместить), события,
 * маршруты и параметры пути, сервисы, сущности и поля БД, клиентская валидация (PK, FK,
 * пути, ссылки событий), переименование поля во всех слоях, мост журнала превью.
 * Без React — покрыто тестами.
 */
import {
  CONTAINER_TYPES,
  FIELD_TYPES,
  HTTP_METHODS,
  PARAM_TYPES,
  UI_TYPES,
  type AppIssue,
  type AppModel,
  type Device,
  type Entity,
  type EntityField,
  type Page,
  type Route,
  type Service,
  type ServiceFunction,
  type UiEvent,
  type UiNode,
} from './types';

export const DEVICE_WIDTH: Record<Device, number> = { desktop: 1280, tablet: 834, mobile: 390 };

const IDENT_RE = /^[a-z_][a-z0-9_]{0,62}$/;
const CLASS_RE = /^[A-Z][A-Za-z0-9]{0,62}$/;
const NODE_ID_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const PATH_RE = /^\/api(\/([A-Za-z0-9_-]+|\{[a-z_][a-z0-9_]*\}))*$/;
const PATH_PARAM_RE = /\{([a-z_][a-z0-9_]*)\}/g;

export const isIdent = (s: string) => IDENT_RE.test(s);
export const isClassName = (s: string) => CLASS_RE.test(s);
export const isNodeId = (s: string) => NODE_ID_RE.test(s);
export const isApiPath = (s: string) => PATH_RE.test(s);

/* --------------------------------------------------------- нормализация */

function normNode(n: Partial<UiNode>): UiNode {
  return {
    id: String(n.id ?? ''),
    type: String(n.type ?? 'Container'),
    props: { ...(n.props ?? {}) },
    style: { ...(n.style ?? {}) },
    events: { ...(n.events ?? {}) },
    responsive: { ...(n.responsive ?? {}) },
    children: (n.children ?? []).map(normNode),
  };
}

export function normalizeModel(m: Partial<AppModel> | null | undefined): AppModel {
  return {
    version: m?.version ?? 1,
    name: m?.name ?? 'app',
    ui: { pages: (m?.ui?.pages ?? []).map((p) => ({ ...p, root: normNode(p.root) })) },
    backend: { services: (m?.backend?.services ?? []).map((s) => ({ ...s, functions: (s.functions ?? []).map((f) => ({ ...f, params: f.params ?? [], returns: f.returns ?? 'json', logic: f.logic ?? { steps: [] }, description: f.description ?? '' })) })) },
    api: { routes: (m?.api?.routes ?? []).map((r) => ({ ...r, summary: r.summary ?? '', params: r.params ?? [], errors: r.errors ?? [] })) },
    db: { entities: (m?.db?.entities ?? []).map((e) => ({ ...e, fields: (e.fields ?? []).map((f) => ({ ...f, primary_key: f.primary_key ?? false, nullable: f.nullable ?? false, unique: f.unique ?? false })) })) },
  };
}

export function isEmptyModel(m: AppModel | null | undefined): boolean {
  return !m || (!m.ui.pages.length && !m.api.routes.length && !m.db.entities.length && !m.backend.services.length);
}

export function sameModel(a: AppModel | null, b: AppModel | null): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/* ---------------------------------------------------------------- UI */

export function isContainer(type: string): boolean {
  return (CONTAINER_TYPES as readonly string[]).includes(type);
}

export function walk(node: UiNode, out: UiNode[] = []): UiNode[] {
  out.push(node);
  for (const c of node.children) walk(c, out);
  return out;
}

export function allUiNodes(model: AppModel): { page: Page; node: UiNode }[] {
  return model.ui.pages.flatMap((page) => walk(page.root).map((node) => ({ page, node })));
}

export function findNode(root: UiNode, id: string): UiNode | null {
  if (root.id === id) return root;
  for (const c of root.children) {
    const f = findNode(c, id);
    if (f) return f;
  }
  return null;
}

export function findParent(root: UiNode, id: string): { parent: UiNode; index: number } | null {
  for (let i = 0; i < root.children.length; i++) {
    if (root.children[i].id === id) return { parent: root, index: i };
    const f = findParent(root.children[i], id);
    if (f) return f;
  }
  return null;
}

export function pageOfNode(model: AppModel, id: string): Page | null {
  return model.ui.pages.find((p) => !!findNode(p.root, id)) ?? null;
}

function mapTree(node: UiNode, fn: (n: UiNode) => UiNode): UiNode {
  const mapped = fn(node);
  return { ...mapped, children: mapped.children.map((c) => mapTree(c, fn)) };
}

function mapRoots(model: AppModel, fn: (root: UiNode) => UiNode): AppModel {
  return { ...model, ui: { pages: model.ui.pages.map((p) => ({ ...p, root: fn(p.root) })) } };
}

const DEFAULT_PROPS: Record<string, Record<string, unknown>> = {
  Container: { direction: 'column' },
  Text: { text: 'Текст' },
  Heading: { text: 'Заголовок', level: 2 },
  Button: { text: 'Кнопка', variant: 'primary' },
  Input: { label: 'Поле', placeholder: '' },
  Textarea: { label: 'Текст', rows: 3 },
  Select: { label: 'Выбор', options: ['a', 'b'] },
  Checkbox: { label: 'Флажок' },
  Image: { src: '', alt: '' },
  Card: { title: 'Карточка' },
  Table: { columns: [{ field: 'id', label: 'ID' }] },
  Form: {},
  Navigation: {},
};

/** Уникальный id элемента: Тип + номер. */
export function newUiNodeId(model: AppModel, type: string): string {
  const ids = new Set(allUiNodes(model).map((x) => x.node.id));
  let i = 1;
  while (ids.has(`${type}${i}`)) i++;
  return `${type}${i}`;
}

export function newUiNode(model: AppModel, type: string): UiNode {
  if (!(UI_TYPES as readonly string[]).includes(type)) throw new Error(`Неизвестный компонент ${type}`);
  const id = newUiNodeId(model, type);
  const props = structuredClone(DEFAULT_PROPS[type] ?? {});
  if (type === 'Input' || type === 'Textarea' || type === 'Select' || type === 'Checkbox') props.name = id.toLowerCase();
  return { id, type, props, style: {}, events: {}, responsive: {}, children: [] };
}

export type TreeResult = { ok: true; model: AppModel } | { ok: false; reason: 'notContainer' | 'cannotMove' | 'rootLocked' | 'notFound'; model: AppModel };

/** Добавить элемент в контейнер parentId (в конец или по индексу). */
export function addUiNode(model: AppModel, parentId: string, node: UiNode, index?: number): TreeResult {
  const page = pageOfNode(model, parentId);
  const parent = page ? findNode(page.root, parentId) : null;
  if (!parent) return { ok: false, reason: 'notFound', model };
  if (!isContainer(parent.type)) return { ok: false, reason: 'notContainer', model };
  const next = mapRoots(model, (root) =>
    mapTree(root, (n) => {
      if (n.id !== parentId) return n;
      const children = [...n.children];
      children.splice(index === undefined ? children.length : Math.max(0, Math.min(index, children.length)), 0, node);
      return { ...n, children };
    }),
  );
  return { ok: true, model: next };
}

function removeFromTree(node: UiNode, id: string): UiNode {
  return { ...node, children: node.children.filter((c) => c.id !== id).map((c) => removeFromTree(c, id)) };
}

/** Удалить элемент (корень страницы удалить нельзя). События, ссылающиеся на него, очищаются от target. */
export function removeUiNode(model: AppModel, id: string): TreeResult {
  if (model.ui.pages.some((p) => p.root.id === id)) return { ok: false, reason: 'rootLocked', model };
  if (!pageOfNode(model, id)) return { ok: false, reason: 'notFound', model };
  let next = mapRoots(model, (root) => removeFromTree(root, id));
  next = mapRoots(next, (root) =>
    mapTree(root, (n) => {
      const ev = n.events.on_click;
      if (ev && ev.target === id && ev.action !== 'navigate') return { ...n, events: { ...n.events, on_click: { ...ev, target: null } } };
      return n;
    }),
  );
  return { ok: true, model: next };
}

/** Переместить элемент в контейнер newParentId на позицию index (между страницами тоже). */
export function moveUiNode(model: AppModel, id: string, newParentId: string, index?: number): TreeResult {
  if (model.ui.pages.some((p) => p.root.id === id)) return { ok: false, reason: 'rootLocked', model };
  const page = pageOfNode(model, id);
  const node = page ? findNode(page.root, id) : null;
  if (!node) return { ok: false, reason: 'notFound', model };
  if (findNode(node, newParentId)) return { ok: false, reason: 'cannotMove', model };
  const target = pageOfNode(model, newParentId);
  const parentNode = target ? findNode(target.root, newParentId) : null;
  if (!parentNode) return { ok: false, reason: 'notFound', model };
  if (!isContainer(parentNode.type)) return { ok: false, reason: 'notContainer', model };
  // индекс внутри того же родителя сдвигается после удаления
  const before = findParent(page!.root, id);
  let idx = index;
  if (before && before.parent.id === newParentId && idx !== undefined && before.index < idx) idx -= 1;
  const without = mapRoots(model, (root) => removeFromTree(root, id));
  return addUiNode(without, newParentId, node, idx);
}

/** Сдвинуть элемент на одну позицию среди соседей. */
export function shiftUiNode(model: AppModel, id: string, dir: -1 | 1): TreeResult {
  const page = pageOfNode(model, id);
  const info = page ? findParent(page.root, id) : null;
  if (!info) return { ok: false, reason: 'rootLocked', model };
  const to = info.index + dir;
  if (to < 0 || to >= info.parent.children.length) return { ok: true, model };
  return moveUiNode(model, id, info.parent.id, dir > 0 ? to + 1 : to);
}

export function updateUiNode(model: AppModel, id: string, patch: Partial<UiNode>): AppModel {
  return mapRoots(model, (root) => mapTree(root, (n) => (n.id === id ? { ...n, ...patch } : n)));
}

/** Переименовать id элемента с обновлением ссылок событий. */
export function renameUiNode(model: AppModel, id: string, next: string): { ok: boolean; model: AppModel } {
  if (!isNodeId(next) || allUiNodes(model).some((x) => x.node.id === next)) return { ok: false, model };
  return {
    ok: true,
    model: mapRoots(model, (root) =>
      mapTree(root, (n) => {
        let out = n.id === id ? { ...n, id: next } : n;
        const ev = out.events.on_click;
        if (ev && ev.target === id && ev.action !== 'navigate') out = { ...out, events: { ...out.events, on_click: { ...ev, target: next } } };
        return out;
      }),
    ),
  };
}

export function addPage(model: AppModel): AppModel {
  let i = model.ui.pages.length + 1;
  while (model.ui.pages.some((p) => p.id === `page${i}`)) i++;
  const id = `page${i}`;
  const route = model.ui.pages.some((p) => p.route === '/') ? `/${id}` : '/';
  const rootId = newUiNodeId(model, 'Container');
  const page: Page = { id, name: `Страница ${i}`, route, root: { id: rootId, type: 'Container', props: { direction: 'column' }, style: {}, events: {}, responsive: {}, children: [] } };
  return { ...model, ui: { pages: [...model.ui.pages, page] } };
}

/* ------------------------------------------------------------- события */

export function setEvent(model: AppModel, nodeId: string, ev: UiEvent | null): AppModel {
  return mapRoots(model, (root) =>
    mapTree(root, (n) => {
      if (n.id !== nodeId) return n;
      const events = { ...n.events };
      if (ev) events.on_click = ev;
      else delete events.on_click;
      return { ...n, events };
    }),
  );
}

/** Цепочка события для UPG-подсказки: элемент → маршрут → обработчик. */
export function eventChain(model: AppModel, node: UiNode): string[] {
  const ev = node.events.on_click;
  if (!ev) return [];
  const chain = [node.id];
  if (ev.action === 'call_api') {
    const r = model.api.routes.find((x) => x.id === ev.route_id);
    if (!r) return [...chain, `? ${ev.route_id ?? ''}`];
    chain.push(`${r.method} ${r.path}`);
    if (r.handler.kind === 'service') {
      const svc = model.backend.services.find((s) => s.id === r.handler.service_id);
      const fn = svc?.functions.find((f) => f.id === r.handler.function_id);
      chain.push(svc && fn ? `${svc.name}.${fn.name}` : '?');
    } else {
      const ent = model.db.entities.find((e) => e.id === r.handler.entity);
      chain.push(`${ent?.name ?? '?'}.${r.handler.op ?? '?'}`);
    }
    if (ev.target) chain.push(`→ ${ev.target}`);
  } else if (ev.action === 'navigate') chain.push(`page:${ev.target ?? '?'}`);
  else chain.push(`${ev.target ?? '?'} ← «${ev.value ?? ''}»`);
  return chain;
}

/* ------------------------------------------------------------- маршруты */

export function pathParams(path: string): string[] {
  return Array.from(path.matchAll(PATH_PARAM_RE), (m) => m[1]);
}

function uniqueId(base: string, taken: Set<string>): string {
  let id = base;
  let i = 2;
  while (taken.has(id)) id = `${base}_${i++}`;
  return id;
}

export function newRoute(model: AppModel): Route {
  const id = uniqueId('route', new Set(model.api.routes.map((r) => r.id)));
  const ent = model.db.entities[0];
  return {
    id,
    method: 'GET',
    path: `/api/${id}`,
    summary: '',
    params: [],
    errors: [],
    handler: ent ? { kind: 'crud', entity: ent.id, op: 'list' } : { kind: 'service', service_id: model.backend.services[0]?.id ?? null, function_id: model.backend.services[0]?.functions[0]?.id ?? null },
  };
}

export function addRoute(model: AppModel): { model: AppModel; id: string } {
  const r = newRoute(model);
  return { model: { ...model, api: { routes: [...model.api.routes, r] } }, id: r.id };
}

export function updateRoute(model: AppModel, id: string, patch: Partial<Route>): AppModel {
  return { ...model, api: { routes: model.api.routes.map((r) => (r.id === id ? { ...r, ...patch } : r)) } };
}

export function removeRoute(model: AppModel, id: string): AppModel {
  return { ...model, api: { routes: model.api.routes.filter((r) => r.id !== id) } };
}

/** Добавить в params параметры пути, которых не хватает, и убрать path-параметры, которых нет в пути. */
export function syncPathParams(route: Route): Route {
  const inPath = pathParams(route.path);
  const kept = route.params.filter((p) => p.location !== 'path' || inPath.includes(p.name));
  for (const name of inPath) {
    if (!kept.some((p) => p.location === 'path' && p.name === name)) kept.push({ name, location: 'path', type: name === 'id' ? 'uuid' : 'text', required: true });
  }
  return { ...route, params: kept };
}

/** Модели данных для request/response: сущности и их *Create, обёртки list[...]. */
export function modelNames(model: AppModel): string[] {
  return model.db.entities.flatMap((e) => [e.name, `${e.name}Create`]);
}

export function uiNodesCallingRoute(model: AppModel, routeId: string): string[] {
  return allUiNodes(model)
    .filter(({ node }) => node.events.on_click?.action === 'call_api' && node.events.on_click.route_id === routeId)
    .map(({ node }) => node.id);
}

export function routesUsingFunction(model: AppModel, serviceId: string, fnId: string): Route[] {
  return model.api.routes.filter((r) => r.handler.kind === 'service' && r.handler.service_id === serviceId && r.handler.function_id === fnId);
}

/* ------------------------------------------------------------- сервисы */

export function addService(model: AppModel): { model: AppModel; id: string } {
  const id = uniqueId('service', new Set(model.backend.services.map((s) => s.id)));
  const names = new Set(model.backend.services.map((s) => s.name));
  let n = 1;
  while (names.has(`Service${n}`)) n++;
  const svc: Service = { id, name: `Service${n}`, functions: [] };
  return { model: { ...model, backend: { services: [...model.backend.services, svc] } }, id };
}

export function addFunction(model: AppModel, serviceId: string): { model: AppModel; id: string } {
  const svc = model.backend.services.find((s) => s.id === serviceId);
  if (!svc) return { model, id: '' };
  const id = uniqueId('fn', new Set(svc.functions.map((f) => f.id)));
  const fn: ServiceFunction = { id, name: id, params: [], returns: 'json', description: '', logic: { steps: [{ op: 'return', value: null }] } };
  return { model: updateService(model, serviceId, { functions: [...svc.functions, fn] }), id };
}

export function updateService(model: AppModel, id: string, patch: Partial<Service>): AppModel {
  return { ...model, backend: { services: model.backend.services.map((s) => (s.id === id ? { ...s, ...patch } : s)) } };
}

export function updateFunction(model: AppModel, serviceId: string, fnId: string, patch: Partial<ServiceFunction>): AppModel {
  const svc = model.backend.services.find((s) => s.id === serviceId);
  if (!svc) return model;
  return updateService(model, serviceId, { functions: svc.functions.map((f) => (f.id === fnId ? { ...f, ...patch } : f)) });
}

export function removeFunction(model: AppModel, serviceId: string, fnId: string): AppModel {
  const svc = model.backend.services.find((s) => s.id === serviceId);
  if (!svc) return model;
  return updateService(model, serviceId, { functions: svc.functions.filter((f) => f.id !== fnId) });
}

export function removeService(model: AppModel, id: string): AppModel {
  return { ...model, backend: { services: model.backend.services.filter((s) => s.id !== id) } };
}

/* ------------------------------------------------------------------ БД */

export function addEntity(model: AppModel): { model: AppModel; id: string } {
  const id = uniqueId('items', new Set(model.db.entities.map((e) => e.id)));
  const names = new Set(model.db.entities.map((e) => e.name));
  let n = 1;
  while (names.has(n === 1 ? 'Item' : `Item${n}`)) n++;
  const ent: Entity = { id, name: n === 1 ? 'Item' : `Item${n}`, table: id, fields: [{ name: 'id', type: 'uuid', primary_key: true, nullable: false, unique: false }] };
  return { model: { ...model, db: { entities: [...model.db.entities, ent] } }, id };
}

export function updateEntity(model: AppModel, id: string, patch: Partial<Entity>): AppModel {
  return { ...model, db: { entities: model.db.entities.map((e) => (e.id === id ? { ...e, ...patch } : e)) } };
}

export function removeEntity(model: AppModel, id: string): AppModel {
  return { ...model, db: { entities: model.db.entities.filter((e) => e.id !== id) } };
}

export function addField(model: AppModel, entityId: string): { model: AppModel; name: string } {
  const ent = model.db.entities.find((e) => e.id === entityId);
  if (!ent) return { model, name: '' };
  const name = uniqueId('field', new Set(ent.fields.map((f) => f.name)));
  const field: EntityField = { name, type: 'text', primary_key: false, nullable: true, unique: false };
  return { model: updateEntity(model, entityId, { fields: [...ent.fields, field] }), name };
}

export function updateField(model: AppModel, entityId: string, name: string, patch: Partial<EntityField>): AppModel {
  const ent = model.db.entities.find((e) => e.id === entityId);
  if (!ent) return model;
  return updateEntity(model, entityId, {
    fields: ent.fields.map((f) => {
      if (f.name !== name) return f;
      const next = { ...f, ...patch };
      if (next.primary_key) next.nullable = false;
      return next;
    }),
  });
}

export function removeField(model: AppModel, entityId: string, name: string): AppModel {
  const ent = model.db.entities.find((e) => e.id === entityId);
  if (!ent) return model;
  return updateEntity(model, entityId, { fields: ent.fields.filter((f) => f.name !== name) });
}

function renameKeysInStep(step: Record<string, unknown>, entityId: string, from: string, to: string): Record<string, unknown> {
  if (step.entity !== entityId) return step;
  const out = { ...step };
  if (out.values && typeof out.values === 'object') {
    out.values = Object.fromEntries(Object.entries(out.values as Record<string, unknown>).map(([k, v]) => [k === from ? to : k, v]));
  }
  if (out.order_by === from) out.order_by = to;
  return out;
}

/**
 * Переименовать поле во всех слоях одним изменением модели: FK других сущностей, шаги логики
 * сервисов (values/order_by), фильтры query у CRUD list, колонки таблиц UI.
 */
export function renameField(model: AppModel, entityId: string, from: string, to: string): { ok: boolean; model: AppModel; touched: string[] } {
  const ent = model.db.entities.find((e) => e.id === entityId);
  if (!ent || !isIdent(to) || ent.fields.some((f) => f.name === to)) return { ok: false, model, touched: [] };
  const touched: string[] = [`db.${entityId}`];
  let next = updateField(model, entityId, from, { name: to });
  next = {
    ...next,
    db: {
      entities: next.db.entities.map((e) => ({
        ...e,
        fields: e.fields.map((f) => {
          if (f.foreign_key && f.foreign_key.entity === entityId && f.foreign_key.field === from) {
            touched.push(`db.${e.id}.${f.name}`);
            return { ...f, foreign_key: { ...f.foreign_key, field: to } };
          }
          return f;
        }),
      })),
    },
    backend: {
      services: next.backend.services.map((s) => ({
        ...s,
        functions: s.functions.map((fn) => {
          const steps = fn.logic.steps ?? [];
          const mapped = steps.map((st) => renameKeysInStep(st, entityId, from, to));
          if (JSON.stringify(mapped) !== JSON.stringify(steps)) touched.push(`backend.${s.id}.${fn.id}`);
          return { ...fn, logic: { ...fn.logic, steps: mapped as ServiceFunction['logic']['steps'] } };
        }),
      })),
    },
    api: {
      routes: next.api.routes.map((r) => {
        if (r.handler.kind !== 'crud' || r.handler.entity !== entityId || r.handler.op !== 'list') return r;
        if (!r.params.some((p) => p.location === 'query' && p.name === from)) return r;
        touched.push(`api.${r.id}`);
        return { ...r, params: r.params.map((p) => (p.location === 'query' && p.name === from ? { ...p, name: to } : p)) };
      }),
    },
  };
  // колонки таблиц, выводящих ответ маршрутов этой сущности
  const routeIds = new Set(next.api.routes.filter((r) => r.handler.kind === 'crud' && r.handler.entity === entityId).map((r) => r.id));
  const tables = new Set(allUiNodes(next).filter(({ node }) => node.events.on_click?.action === 'call_api' && routeIds.has(node.events.on_click.route_id ?? '')).map(({ node }) => node.events.on_click!.target ?? ''));
  next = mapRoots(next, (root) =>
    mapTree(root, (n) => {
      if (n.type !== 'Table' || !tables.has(n.id) || !Array.isArray(n.props.columns)) return n;
      const cols = (n.props.columns as unknown[]).map((c) => (c && typeof c === 'object' && (c as { field?: string }).field === from ? { ...(c as object), field: to } : c));
      touched.push(`ui.${n.id}`);
      return { ...n, props: { ...n.props, columns: cols } };
    }),
  );
  return { ok: true, model: next, touched };
}

export interface FkProblem {
  entity: string;
  field: string;
  code: 'unknown_entity' | 'unknown_field' | 'fk_not_unique' | 'fk_type_mismatch';
  message: string;
}

/** Клиентская проверка внешних ключей (те же правила, что в backend validate_app_model). */
export function fkProblems(model: AppModel): FkProblem[] {
  const out: FkProblem[] = [];
  for (const e of model.db.entities) {
    for (const f of e.fields) {
      const fk = f.foreign_key;
      if (!fk) continue;
      const target = model.db.entities.find((x) => x.id === fk.entity);
      const tf = target?.fields.find((x) => x.name === fk.field);
      if (!target) out.push({ entity: e.id, field: f.name, code: 'unknown_entity', message: `Внешний ключ ${e.name}.${f.name} ссылается на несуществующую сущность «${fk.entity}»` });
      else if (!tf) out.push({ entity: e.id, field: f.name, code: 'unknown_field', message: `Внешний ключ ${e.name}.${f.name} ссылается на несуществующее поле ${target.name}.${fk.field}` });
      else {
        if (!tf.primary_key && !tf.unique) out.push({ entity: e.id, field: f.name, code: 'fk_not_unique', message: `Внешний ключ ${e.name}.${f.name} должен ссылаться на первичный ключ или уникальное поле` });
        if (tf.type !== f.type) out.push({ entity: e.id, field: f.name, code: 'fk_type_mismatch', message: `Тип ${e.name}.${f.name} (${f.type}) не совпадает с типом ${target.name}.${tf.name} (${tf.type})` });
      }
    }
  }
  return out;
}

/** Поля, на которые можно сослаться внешним ключом (PK или UNIQUE) с тем же типом. */
export function fkCandidates(model: AppModel, type: string): { entity: string; field: string; label: string }[] {
  return model.db.entities.flatMap((e) =>
    e.fields.filter((f) => (f.primary_key || f.unique) && f.type === type).map((f) => ({ entity: e.id, field: f.name, label: `${e.name}.${f.name}` })),
  );
}

/* ------------------------------------------------------- валидация */

/** Быстрая клиентская валидация (подмножество правил backend) — для подсветки до сохранения. */
export function validateClient(model: AppModel): AppIssue[] {
  const issues: AppIssue[] = [];
  const err = (code: string, message: string, ref: string, level: 'error' | 'warning' = 'error') => issues.push({ level, code, message, ref });
  const eids = new Set<string>();
  for (const e of model.db.entities) {
    const ref = `db.${e.id}`;
    if (eids.has(e.id)) err('duplicate_id', `Повторяющийся id сущности ${e.id}`, ref);
    eids.add(e.id);
    if (!isIdent(e.id)) err('invalid_identifier', `id сущности «${e.id}» должен быть snake_case`, ref);
    if (!isClassName(e.name)) err('invalid_identifier', `Имя сущности «${e.name}» должно быть в PascalCase`, ref);
    if (!isIdent(e.table)) err('invalid_identifier', `Имя таблицы «${e.table}» недопустимо`, ref);
    const names = new Set<string>();
    for (const f of e.fields) {
      const fref = `${ref}.${f.name}`;
      if (names.has(f.name)) err('duplicate_field', `Поле ${f.name} в ${e.name} объявлено дважды`, fref);
      names.add(f.name);
      if (!isIdent(f.name)) err('invalid_identifier', `Имя поля «${f.name}» должно быть snake_case`, fref);
      if (!(FIELD_TYPES as readonly string[]).includes(f.type)) err('invalid_field_type', `Тип поля ${e.name}.${f.name} «${f.type}» не поддерживается`, fref);
      if (f.primary_key && f.nullable) err('nullable_pk', `Первичный ключ ${e.name}.${f.name} не может быть nullable`, fref);
    }
    const pks = e.fields.filter((f) => f.primary_key);
    if (pks.length !== 1) err('primary_key_required', `У сущности ${e.name} должен быть ровно один первичный ключ (найдено ${pks.length})`, ref);
    else if (pks[0].type !== 'uuid' && pks[0].type !== 'int') err('invalid_primary_key', `Первичный ключ ${e.name}.${pks[0].name} должен быть uuid или int`, ref);
  }
  for (const p of fkProblems(model)) err(p.code, p.message, `db.${p.entity}.${p.field}`);
  for (const s of model.backend.services) {
    if (!isClassName(s.name)) err('invalid_identifier', `Имя сервиса «${s.name}» должно быть в PascalCase`, `backend.${s.id}`);
    for (const f of s.functions) {
      if (!isIdent(f.name)) err('invalid_identifier', `Имя функции «${f.name}» недопустимо`, `backend.${s.id}.${f.id}`);
      for (const p of f.params) {
        if (!isIdent(p.name)) err('invalid_identifier', `Параметр «${p.name}» функции ${s.name}.${f.name} недопустим`, `backend.${s.id}.${f.id}`);
        if (!(PARAM_TYPES as readonly string[]).includes(p.type)) err('invalid_param_type', `Тип параметра ${p.name} «${p.type}» не поддерживается`, `backend.${s.id}.${f.id}`);
      }
    }
  }
  const rids = new Set<string>();
  const sigs = new Set<string>();
  for (const r of model.api.routes) {
    const ref = `api.${r.id}`;
    if (rids.has(r.id)) err('duplicate_id', `Повторяющийся id маршрута ${r.id}`, ref);
    rids.add(r.id);
    if (!isIdent(r.id)) err('invalid_identifier', `id маршрута «${r.id}» должен быть snake_case`, ref);
    if (!(HTTP_METHODS as readonly string[]).includes(r.method)) err('invalid_method', `Метод ${r.method} не поддерживается`, ref);
    if (!isApiPath(r.path)) err('invalid_path', `Путь «${r.path}» должен начинаться с /api/`, ref);
    const sig = `${r.method} ${r.path.replace(PATH_PARAM_RE, '{}')}`;
    if (sigs.has(sig)) err('duplicate_route', `Маршрут ${r.method} ${r.path} объявлен дважды`, ref);
    sigs.add(sig);
    const inPath = pathParams(r.path);
    const declared = r.params.filter((p) => p.location === 'path').map((p) => p.name);
    for (const n of inPath) if (!declared.includes(n)) err('undeclared_path_param', `Параметр пути {${n}} не описан в params`, ref);
    for (const n of declared) if (!inPath.includes(n)) err('unknown_path_param', `Параметр ${n} (path) отсутствует в пути ${r.path}`, ref);
    for (const e of r.errors) if (e.status < 400 || e.status > 599) err('invalid_error_status', `Код ошибки ${e.status} должен быть 4xx/5xx`, ref);
    if (r.handler.kind === 'crud') {
      if (!model.db.entities.some((e) => e.id === r.handler.entity)) err('unknown_entity', `Маршрут ${r.id}: сущность «${r.handler.entity ?? ''}» не найдена`, ref);
    } else {
      const svc = model.backend.services.find((s) => s.id === r.handler.service_id);
      if (!svc?.functions.some((f) => f.id === r.handler.function_id)) err('unknown_service', `Маршрут ${r.id}: функция сервиса ${r.handler.service_id ?? ''}.${r.handler.function_id ?? ''} не найдена`, ref);
    }
    const known = new Set(modelNames(model));
    for (const m of [r.request_model, r.response_model]) {
      if (!m) continue;
      const inner = m.startsWith('list[') && m.endsWith(']') ? m.slice(5, -1) : m;
      if (!known.has(inner)) err('unknown_model', `Маршрут ${r.id}: модель «${m}» не найдена`, ref);
    }
  }
  const nodeIds = new Set<string>();
  const pageIds = new Set(model.ui.pages.map((p) => p.id));
  for (const { node } of allUiNodes(model)) {
    if (nodeIds.has(node.id)) err('duplicate_id', `Повторяющийся id UI-элемента ${node.id}`, `ui.${node.id}`);
    nodeIds.add(node.id);
    if (!isNodeId(node.id)) err('invalid_identifier', `id UI-элемента «${node.id}» недопустим`, `ui.${node.id}`);
  }
  for (const { node } of allUiNodes(model)) {
    const ev = node.events.on_click;
    if (!ev) continue;
    const ref = `ui.${node.id}.on_click`;
    if (ev.action === 'call_api') {
      if (!model.api.routes.some((r) => r.id === ev.route_id)) err('unknown_route', `Элемент ${node.id}: маршрут API «${ev.route_id ?? ''}» не найден`, ref);
      if (ev.target && !nodeIds.has(ev.target)) err('unknown_target', `Элемент ${node.id}: цель «${ev.target}» не найдена`, ref);
    } else if (ev.action === 'navigate') {
      if (!pageIds.has(ev.target ?? '')) err('unknown_page', `Элемент ${node.id}: страница «${ev.target ?? ''}» не найдена`, ref);
    } else if (ev.action === 'set_text') {
      if (!nodeIds.has(ev.target ?? '')) err('unknown_target', `Элемент ${node.id}: цель «${ev.target ?? ''}» не найдена`, ref);
    } else err('unknown_action', `Действие «${ev.action}» не поддерживается`, ref);
  }
  return issues;
}

/** Проблемы, относящиеся к ссылке (ref начинается с префикса). */
export function issuesFor(issues: AppIssue[], prefix: string): AppIssue[] {
  return issues.filter((i) => i.ref === prefix || (i.ref ?? '').startsWith(`${prefix}.`));
}

/* -------------------------------------------------------------- превью */

export const PREVIEW_SANDBOX = 'allow-scripts';
export const PREVIEW_MSG = 'bc-app-preview-log';

/**
 * Мост журнала: скрипт внутри srcdoc пересылает новые записи #bc-preview-log родителю через
 * postMessage. iframe без allow-same-origin имеет непрозрачный origin — родитель проверяет
 * event.source и тип сообщения, а не origin.
 */
export function injectPreviewBridge(html: string): string {
  const script = `<script>(function(){var l=document.getElementById("bc-preview-log");if(!l||!window.parent)return;new MutationObserver(function(ms){ms.forEach(function(m){m.addedNodes.forEach(function(n){if(n.nodeType===1)window.parent.postMessage({type:"${PREVIEW_MSG}",text:String(n.textContent||"")},"*");});});}).observe(l,{childList:true});})();<\/script>`;
  const i = html.lastIndexOf('</body>');
  return i >= 0 ? html.slice(0, i) + script + html.slice(i) : html + script;
}

/** Разбор записи журнала превью: «… запрос: METHOD /url {json}». */
export function parsePreviewLog(text: string): { method: string; url: string; body: string } | null {
  const m = /(GET|POST|PUT|PATCH|DELETE)\s+(\S+)\s*(.*)$/.exec(text);
  return m ? { method: m[1], url: m[2], body: m[3] } : null;
}

/* ------------------------------------------------------------- UPG */

/** UPG-идентификаторы App Builder: uicomponent:pid:app::page::node, apiendpoint:pid:app::M::path, datamodel:pid:app::entity. */
export function parseAppUpgId(entityId: string): { kind: 'ui' | 'api' | 'db'; pid: string; parts: string[] } | null {
  const m = /^(uicomponent|apiendpoint|datamodel):([^:]+):(.+)$/.exec(entityId);
  if (!m) return null;
  const kind = m[1] === 'uicomponent' ? 'ui' : m[1] === 'apiendpoint' ? 'api' : 'db';
  return { kind, pid: m[2], parts: m[3].split('::') };
}

export type AppTarget = { section: 'ui'; page: string; node: string } | { section: 'api'; route: string } | { section: 'db'; entity: string };

export function resolveAppUpg(entityId: string, model: AppModel): AppTarget | null {
  const p = parseAppUpgId(entityId);
  if (!p || p.parts[0] !== 'app') return null;
  if (p.kind === 'ui') {
    const [, page, node] = p.parts;
    return pageOfNode(model, node ?? '') ? { section: 'ui', page, node } : null;
  }
  if (p.kind === 'api') {
    const [, method, path] = p.parts;
    const r = model.api.routes.find((x) => x.method === method && x.path === path);
    return r ? { section: 'api', route: r.id } : null;
  }
  const [, eid] = p.parts;
  return model.db.entities.some((e) => e.id === eid) ? { section: 'db', entity: eid } : null;
}

export function upgIdFor(pid: string, target: AppTarget, model: AppModel): string | null {
  if (target.section === 'ui') return `uicomponent:${pid}:app::${target.page}::${target.node}`;
  if (target.section === 'db') return `datamodel:${pid}:app::${target.entity}`;
  const r = model.api.routes.find((x) => x.id === target.route);
  return r ? `apiendpoint:${pid}:app::${r.method}::${r.path}` : null;
}

/* ---------------------------------------------------- шаблон calc_web */

function ui(id: string, type: string, props: Record<string, unknown> = {}, children: UiNode[] = [], extra: Partial<UiNode> = {}): UiNode {
  return { id, type, props, style: {}, events: {}, responsive: {}, children, ...extra };
}

/** Клиентская копия шаблона calc_web (DEMO_DATA.app) — запасной путь, если маршрут /app/demo недоступен. */
export function calcWebTemplate(): AppModel {
  const keyId: Record<string, string> = { '+': 'plus', '-': 'minus', '*': 'mul', '/': 'div', '(': 'lp', ')': 'rp', '.': 'dot' };
  const keys = ['789/', '456*', '123-', '0.()+'].flatMap((row) => row.split('')).map((ch) =>
    ui(`Key_${keyId[ch] ?? ch}`, 'Button', { text: ch, variant: 'secondary' }, [], { events: { on_click: { action: 'set_text', target: 'ExpressionInput', value: ch, append: true } } }),
  );
  return normalizeModel({
    version: 1,
    name: 'calc_web',
    ui: {
      pages: [
        {
          id: 'calc',
          name: 'Калькулятор',
          route: '/',
          root: ui('CalcScreen', 'Container', {}, [
            ui('Header', 'Heading', { text: 'Калькулятор', level: 1 }),
            ui('CalcCard', 'Card', { title: 'Выражение' }, [
              ui('ExpressionInput', 'Input', { name: 'expression', placeholder: '2 * (3 + 4)', label: 'Выражение' }),
              ui('ErrorAlert', 'Text', { role: 'error' }),
              ui('Keypad', 'Container', { direction: 'row' }, keys, { style: { gap: '6px' }, responsive: { mobile: { gap: '4px' } } }),
              ui('Actions', 'Container', { direction: 'row' }, [
                ui('EvaluateButton', 'Button', { text: 'Вычислить' }, [], { events: { on_click: { action: 'call_api', route_id: 'evaluate', target: 'ResultText', format: '{expression} = {result}' } } }),
                ui('ClearButton', 'Button', { text: 'Очистить', variant: 'secondary' }, [], { events: { on_click: { action: 'set_text', target: 'ExpressionInput', value: '' } } }),
              ]),
              ui('ResultText', 'Text', { text: '' }, [], { style: { font_size: '1.4rem', font_weight: '600' } }),
            ]),
            ui('HistoryCard', 'Card', { title: 'История' }, [
              ui('RefreshHistory', 'Button', { text: 'Обновить историю', variant: 'secondary' }, [], { events: { on_click: { action: 'call_api', route_id: 'history_list', target: 'HistoryList' } } }),
              ui('HistoryList', 'Table', {
                columns: [
                  { field: 'expression', label: 'Выражение' },
                  { field: 'result', label: 'Результат' },
                  { field: 'error', label: 'Ошибка' },
                  { field: 'created_at', label: 'Время' },
                ],
              }),
            ]),
          ], { style: { max_width: '720px' } }),
        },
      ],
    },
    backend: {
      services: [
        {
          id: 'calc_service',
          name: 'CalcService',
          functions: [
            {
              id: 'evaluate',
              name: 'evaluate',
              returns: 'History',
              description: 'Проверяет выражение, вычисляет его и сохраняет результат или ошибку в историю.',
              params: [{ name: 'expression', type: 'text' }],
              logic: {
                steps: [
                  { op: 'validate_non_empty', param: 'expression', message: 'Введите выражение' },
                  { op: 'validate_max_length', param: 'expression', max: 200 },
                  { op: 'arith_eval', param: 'expression', into: 'result', error_into: 'error' },
                  { op: 'insert', entity: 'history', into: 'record', values: { expression: '$expression', result: '$result', error: '$error' } },
                  { op: 'return', value: '$record' },
                ],
              },
            },
          ],
        },
        {
          id: 'system',
          name: 'SystemService',
          functions: [
            {
              id: 'health',
              name: 'health',
              params: [],
              returns: 'json',
              description: 'Состояние сервиса и базы данных.',
              logic: { steps: [{ op: 'db_health', into: 'db_ok' }, { op: 'return_expression', expression: "{'status': 'ok' if db_ok else 'degraded', 'db': db_ok}" }] },
            },
          ],
        },
      ],
    },
    api: {
      routes: [
        { id: 'evaluate', method: 'POST', path: '/api/evaluate', summary: 'Вычислить выражение', params: [], response_model: 'History', errors: [{ status: 422, description: 'Пустое или слишком длинное выражение' }], handler: { kind: 'service', service_id: 'calc_service', function_id: 'evaluate' } },
        { id: 'history_list', method: 'GET', path: '/api/history', summary: 'История вычислений', params: [{ name: 'session_id', location: 'query', type: 'uuid', required: false }], errors: [], handler: { kind: 'crud', entity: 'history', op: 'list' } },
        { id: 'history_delete', method: 'DELETE', path: '/api/history/{id}', summary: 'Удалить запись истории', params: [{ name: 'id', location: 'path', type: 'uuid', required: true }], errors: [{ status: 404, description: 'Запись не найдена' }], handler: { kind: 'crud', entity: 'history', op: 'delete' } },
        { id: 'health', method: 'GET', path: '/api/health', summary: 'Проверка состояния', params: [], errors: [], handler: { kind: 'service', service_id: 'system', function_id: 'health' } },
      ],
    },
    db: {
      entities: [
        {
          id: 'sessions',
          name: 'Session',
          table: 'sessions',
          fields: [
            { name: 'id', type: 'uuid', primary_key: true, nullable: false, unique: false },
            { name: 'client', type: 'text', primary_key: false, nullable: true, unique: false },
            { name: 'created_at', type: 'datetime', primary_key: false, nullable: false, unique: false, default: 'now' },
          ],
        },
        {
          id: 'history',
          name: 'History',
          table: 'history',
          fields: [
            { name: 'id', type: 'uuid', primary_key: true, nullable: false, unique: false },
            { name: 'session_id', type: 'uuid', primary_key: false, nullable: true, unique: false, foreign_key: { entity: 'sessions', field: 'id' } },
            { name: 'expression', type: 'text', primary_key: false, nullable: false, unique: false },
            { name: 'result', type: 'float', primary_key: false, nullable: true, unique: false },
            { name: 'error', type: 'text', primary_key: false, nullable: true, unique: false },
            { name: 'created_at', type: 'datetime', primary_key: false, nullable: false, unique: false, default: 'now' },
          ],
        },
      ],
    },
  });
}

export function blankModel(name: string): AppModel {
  return addPage(normalizeModel({ version: 1, name }));
}
