/**
 * Точка входа студии (маршрут /p/:pid/agents). Временная честная заглушка фундамента —
 * будет заменена реализацией студии. Контракт: default-экспорт компонента с props { pid }.
 */
import type { StudioProps } from '../../shell/StudioWorkspace';
import { StudioPlaceholder } from '../../shell/StudioPlaceholder';

export default function AgentStudio(_props: StudioProps) {
  return <StudioPlaceholder studio="agents" />;
}
