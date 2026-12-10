/**
 * Общая модель графа для холстов React Flow (Architecture Map, Agent Studio, DB Designer).
 * Модель не зависит от UPG: студия строит GraphModel из своих данных и отдаёт её в GraphCanvas.
 */

/** Вид узла (форма + цвет --n-*): mod □, cls ◇, fn ○, dat ▬, ui ▢, ag ⌂, ext — внешний. */
export type GraphNodeKind = 'mod' | 'cls' | 'fn' | 'dat' | 'ui' | 'ag' | 'ext';

/**
 * Стиль ребра (tokens.json → semantic.edge):
 * confirmed — сплошная --fg2; heuristic — пунктир --fg3; aiInferred — пунктир --ai;
 * dynamic — точки --ok; focus — сплошная --acc; bundle — пучок «×N» свёрнутых рёбер.
 */
export type EdgeVariant = 'confirmed' | 'heuristic' | 'aiInferred' | 'dynamic' | 'focus' | 'bundle';

/** Строка «линзы» — содержимое узла, раскрытое на месте. */
export interface LensItem {
  id: string;
  label: string;
  kind: GraphNodeKind;
  badge?: string;
}

export interface GNode {
  id: string;
  kind: GraphNodeKind;
  label: string;
  sublabel?: string;
  /** Группа (PackageFrame); null/undefined — без группы. */
  group?: string | null;
  /** Значок справа от заголовка (например, «12×»). */
  badge?: string;
  /** Происхождение AI (пунктирная рамка --ai, метка AI). */
  ai?: boolean;
  /** Ошибка (красная рамка), например узел упавшего вызова. */
  error?: boolean;
  /** Развёрнутая линза: список вложенных сущностей. */
  lens?: LensItem[];
  /** Тип узла React Flow ('bcnode' по умолчанию; студия может подставить свой, например 'bccode'). */
  view?: string;
  /** Явный размер (иначе — оценка по тексту). */
  width?: number;
  height?: number;
  /** Произвольные данные студии (передаются в кастомный узел). */
  data?: Record<string, unknown>;
}

export interface GEdge {
  id: string;
  source: string;
  target: string;
  variant: EdgeVariant;
  label?: string;
  /** Количество объединённых рёбер (пучок) или вызовов. */
  count?: number;
  /** Ребро входит в цикл зависимостей. */
  cycle?: boolean;
  /** Исходные id рёбер (для пучков). */
  members?: string[];
  data?: Record<string, unknown>;
}

export interface GGroup {
  id: string;
  label: string;
  sublabel?: string;
}

export interface GraphModel {
  nodes: GNode[];
  edges: GEdge[];
  groups: GGroup[];
}

export type LayoutDirection = 'RIGHT' | 'DOWN';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Результат раскладки: координаты узлов относительно своей группы, групп — абсолютные. */
export interface LayoutResult {
  nodes: Record<string, Box>;
  groups: Record<string, Box>;
  /** Где считалась раскладка — показывается в UI честно. */
  engine: 'worker' | 'main' | 'custom';
  ms: number;
}
