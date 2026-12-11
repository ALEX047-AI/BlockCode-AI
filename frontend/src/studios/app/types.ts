/** Типы App Builder — по фактической модели backend (blockcode/appbuilder/model.py). */

export const FIELD_TYPES = ['uuid', 'int', 'float', 'text', 'bool', 'datetime'] as const;
export const PARAM_TYPES = [...FIELD_TYPES, 'json'] as const;
export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export const UI_TYPES = ['Container', 'Text', 'Heading', 'Button', 'Input', 'Textarea', 'Select', 'Checkbox', 'Image', 'Card', 'Table', 'Form', 'Navigation'] as const;
export const CONTAINER_TYPES = ['Container', 'Card', 'Form'] as const;
export const CRUD_OPS = ['list', 'get', 'create', 'update', 'delete'] as const;
export const EVENT_ACTIONS = ['call_api', 'navigate', 'set_text'] as const;
export const LOGIC_OPS = ['validate_non_empty', 'validate_max_length', 'validate_range', 'validate_pattern', 'arith_eval', 'insert', 'list', 'get', 'delete', 'db_health', 'return', 'return_expression'] as const;

export type UiType = (typeof UI_TYPES)[number];
export type EventAction = (typeof EVENT_ACTIONS)[number];
export type Device = 'desktop' | 'tablet' | 'mobile';

export interface ForeignKey {
  entity: string;
  field: string;
}

export interface EntityField {
  name: string;
  type: string;
  primary_key: boolean;
  nullable: boolean;
  unique: boolean;
  default?: unknown;
  foreign_key?: ForeignKey | null;
}

export interface Entity {
  id: string;
  name: string;
  table: string;
  fields: EntityField[];
}

export interface Param {
  name: string;
  type: string;
}

export interface LogicStep {
  op: string;
  [k: string]: unknown;
}

export interface ServiceFunction {
  id: string;
  name: string;
  params: Param[];
  returns: string;
  logic: { steps?: LogicStep[]; [k: string]: unknown };
  description: string;
}

export interface Service {
  id: string;
  name: string;
  functions: ServiceFunction[];
}

export interface RouteParam {
  name: string;
  location: 'path' | 'query';
  type: string;
  required: boolean;
}

export interface RouteError {
  status: number;
  description: string;
}

export interface Handler {
  kind: 'crud' | 'service';
  entity?: string | null;
  op?: string | null;
  service_id?: string | null;
  function_id?: string | null;
}

export interface Route {
  id: string;
  method: string;
  path: string;
  summary: string;
  params: RouteParam[];
  request_model?: string | null;
  response_model?: string | null;
  errors: RouteError[];
  handler: Handler;
}

export interface UiEvent {
  action: string;
  route_id?: string | null;
  target?: string | null;
  value?: string | null;
  append?: boolean;
  format?: string | null;
}

export interface UiNode {
  id: string;
  type: string;
  props: Record<string, unknown>;
  style: Record<string, unknown>;
  events: Record<string, UiEvent>;
  responsive: Record<string, Record<string, unknown>>;
  children: UiNode[];
}

export interface Page {
  id: string;
  name: string;
  route: string;
  root: UiNode;
}

export interface AppModel {
  version: number;
  name: string;
  ui: { pages: Page[] };
  backend: { services: Service[] };
  api: { routes: Route[] };
  db: { entities: Entity[] };
}

export interface AppIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  ref?: string | null;
}

export interface ExportCheckItem {
  id: string;
  status: 'ok' | 'failed' | 'skipped' | string;
  message: string;
}

export interface ExportCheckResult {
  ok: boolean;
  checks: ExportCheckItem[];
}

export interface GeneratedFile {
  path: string;
  content: string;
  language: string;
}

export interface PreviewLogEntry {
  at: number;
  text: string;
}

export type Section = 'ui' | 'backend' | 'api' | 'db' | 'preview' | 'export';
