/** Строки учётных записей: пространство имён i18next `bcaccount` (как у мобильной оболочки). */
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { i18n } from '../i18n';
import { accountEn, accountRu } from './strings';

export const ACCOUNT_NS = 'bcaccount';

let added = false;

export function ensureAccountI18n(): void {
  if (added) return;
  const add = () => {
    if (added) return;
    added = true;
    i18n.addResourceBundle('ru', ACCOUNT_NS, accountRu, true, true);
    i18n.addResourceBundle('en', ACCOUNT_NS, accountEn, true, true);
  };
  if (i18n.isInitialized) add();
  else i18n.on('initialized', add);
}

ensureAccountI18n();

export type AT = (key: string, opts?: Record<string, unknown>) => string;

/** Переводчик пространства имён bcaccount (перерисовывается при смене языка). */
export function useAt(): AT {
  const { t, i18n: inst } = useTranslation();
  ensureAccountI18n();
  const lang = inst.language;
  return useCallback(
    (key: string, opts?: Record<string, unknown>) =>
      (t as unknown as (k: string, o: Record<string, unknown>) => string)(key, { ...opts, ns: ACCOUNT_NS, lng: lang }),
    [t, lang],
  );
}
