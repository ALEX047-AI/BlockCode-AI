import '@testing-library/jest-dom/vitest';
import { installMatchMedia } from './test-utils';
import { initI18n } from './i18n';

// jsdom не реализует matchMedia: по умолчанию — тёмная схема и обычное движение.
installMatchMedia();
initI18n('ru');
