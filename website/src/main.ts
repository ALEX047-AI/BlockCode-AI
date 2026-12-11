/** Клиентский вход сайта: шрифты (локально, @fontsource), токены дизайн-системы, стили, поведение. */
// Только латиница и кириллица: сайт на русском и английском.
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/cyrillic-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/cyrillic-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/cyrillic-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import '@fontsource/ibm-plex-sans/cyrillic-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/cyrillic-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/cyrillic-500.css';
import '../../frontend/src/ds/tokens.css';
import './styles/site.css';

import { initNav } from './client/nav';
import { initTheme } from './client/theme';
import { initTour } from './client/tour';

initTheme();
initNav();
initTour();
