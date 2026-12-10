/**
 * Локализация: i18next + react-i18next. RU — основной язык, EN — второй.
 * Язык берётся из UI-стора и переключается на лету без перезагрузки.
 */
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { ru } from './ru';
import { en } from './en';
import { useUiStore } from '../state/ui';
import { setDefaultToastActionLabel } from '../state/notifications';
import type { UiLanguage } from '../api/types';

export const SUPPORTED_LANGUAGES: readonly UiLanguage[] = ['ru', 'en'];

let started = false;

export function initI18n(lng: UiLanguage = useUiStore.getState().language): typeof i18n {
  if (!i18n.isInitialized) {
    void i18n.use(initReactI18next).init({
      resources: { ru: { translation: ru }, en: { translation: en } },
      lng,
      fallbackLng: 'ru',
      interpolation: { escapeValue: false },
      returnNull: false,
      initImmediate: false,
    } as Parameters<typeof i18n.init>[0]);
  } else if (i18n.language !== lng) {
    void i18n.changeLanguage(lng);
  }
  setDefaultToastActionLabel(() => i18n.t('common.dismiss'));
  if (!started) {
    started = true;
    useUiStore.subscribe((s, prev) => {
      if (s.language !== prev.language) void i18n.changeLanguage(s.language);
    });
  }
  return i18n;
}

export { i18n };
