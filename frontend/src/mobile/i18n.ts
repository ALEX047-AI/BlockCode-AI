/**
 * Строки Mobile Workspace: собственное пространство имён i18next (addResourceBundle), RU — основной.
 * В коде — `const mt = useMt(); mt('code.save')`.
 */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from '../i18n';
import { mobileEn, mobileRu } from './strings';

export const MOBILE_NS = 'bcmobile';

let added = false;

/** Зарегистрировать словари (идемпотентно; до инициализации i18next — по событию initialized). */
export function ensureMobileI18n(): void {
  if (added) return;
  const add = () => {
    if (added) return;
    added = true;
    i18n.addResourceBundle('ru', MOBILE_NS, mobileRu, true, true);
    i18n.addResourceBundle('en', MOBILE_NS, mobileEn, true, true);
  };
  if (i18n.isInitialized) add();
  else i18n.on('initialized', add);
}

ensureMobileI18n();

export type MT = (key: string, opts?: Record<string, unknown>) => string;

/** Переводчик пространства имён bcmobile (перерисовывается при смене языка). */
export function useMt(): MT {
  const { t, i18n: inst } = useTranslation();
  ensureMobileI18n();
  const lang = inst.language;
  return useCallback(
    (key: string, opts?: Record<string, unknown>) => (t as unknown as (k: string, o: Record<string, unknown>) => string)(key, { ...opts, ns: MOBILE_NS, lng: lang }),
    [t, lang],
  );
}

/** Вне React (тосты). */
export function mtStatic(key: string, opts?: Record<string, unknown>): string {
  ensureMobileI18n();
  return (i18n.t as unknown as (k: string, o: Record<string, unknown>) => string)(key, { ...opts, ns: MOBILE_NS });
}
