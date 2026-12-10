/** Идентификаторы студий и проекций UPG. */
export type StudioId = 'hub' | 'blocks' | 'code' | 'map' | 'exec' | 'agents' | 'app';

/** Проекция сущности UPG — студия, в которой её можно показать. */
export type Projection = 'code' | 'blocks' | 'map' | 'exec' | 'agents' | 'app';

/** Студии рабочей области проекта (маршрут /p/:pid/<id>). */
export const WORKSPACE_STUDIOS: readonly Projection[] = ['blocks', 'code', 'map', 'exec', 'agents', 'app'];

export function isProjection(x: string | undefined | null): x is Projection {
  return !!x && (WORKSPACE_STUDIOS as readonly string[]).includes(x);
}

/** Области дока. */
export type DockRegion = 'left' | 'center' | 'right' | 'bottom';
