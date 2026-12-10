/**
 * AI-модуль BlockCode: AI Connection Manager, быстрый переключатель, AI-ассистент (правая панель),
 * ревью changeset. Импорт модуля регистрирует строки (пространство имён `ai`) и панель дока `ai`;
 * окна рисует <AiHost /> (монтируется один раз в корневом layout App.tsx; повторный экземпляр ничего не делает).
 */
import './ai.css';
import { Sparkles } from 'lucide-react';
import { i18n } from '../i18n';
import { registerDockPanel } from '../shell/dockRegistry';
import { registerAiI18n } from './i18n';
import { AssistantPanel } from './assistant/AssistantPanel';

if (i18n.isInitialized) registerAiI18n();
else i18n.on('initialized', () => registerAiI18n());

registerDockPanel({
  id: 'ai',
  region: 'right',
  title: 'ai:panel.title',
  titleKey: true,
  icon: Sparkles,
  studios: 'all',
  component: AssistantPanel,
  order: 10,
});

export { AiHost } from './AiHost';
export { useAiUi } from './store';
export { aiErrorToast } from './notify';
export { onChangesetApplied, CHANGESET_EVENT } from './changeset/logic';
export type { ChangesetEventDetail } from './changeset/logic';
export { statusTone } from './connection/model';
