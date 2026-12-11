/** Точка входа: шрифты, стили DS, тема/плотность на <html>, i18n, панели фундамента, React. */
import { StrictMode } from 'react';
import ReactDOM from 'react-dom/client';

import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';

import './ds/tokens.css';
import './ds/base.css';
import './ds/ds.css';
import './responsive/touch.css';

import { initI18n } from './i18n';
import { startUiDocumentSync } from './state/ui';
import { registerFoundationPanels } from './shell/foundationPanels';
import { App } from './App';
import { registerServiceWorker } from './pwa/register';
import { installTouchMode } from './responsive/touchMode';

// Тема, плотность и язык применяются к <html> до первого рендера — без мигания.
startUiDocumentSync();
// Сенсорный режим (цели касания ≥ 40 px) — по ширине окна, для всех страниц, включая вход и онбординг.
installTouchMode();
initI18n();
registerFoundationPanels();
// PWA: только production-сборка в безопасном контексте; новая версия — по действию пользователя.
registerServiceWorker();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
