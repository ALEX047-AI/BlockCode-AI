/** Тосты ошибок AI с действием «Исправить»: открывают AICM сразу на нужном профиле и поле. */
import { i18n } from '../i18n';
import { registerAiI18n } from './i18n';
import { toast } from '../state/notifications';
import { statusActions } from './connection/model';
import { useAiUi } from './store';
import type { AiProviderX } from './aiApi';

const tr = (key: string, vars?: Record<string, unknown>) => {
  registerAiI18n();
  return i18n.t(`ai:${key}`, vars ?? {}) as string;
};

/** Статусы, которые исправляются в AICM (ключ, адрес, модель, тайм-аут, профиль). */
const FIXABLE = new Set(['invalid_key', 'unreachable', 'model_unavailable', 'timeout', 'network_error', 'unconfigured', 'disabled', 'rate_limited']);

export function aiErrorToast(status: string, message: string | undefined, profileId?: string | null, provider?: AiProviderX): void {
  registerAiI18n();
  const { field } = statusActions(status, provider);
  const title = i18n.exists(`ai:status.title.${status}`) ? tr(`status.title.${status}`) : tr('status.title.provider_error');
  const fixable = FIXABLE.has(status);
  const opts = {
    message,
    action: fixable
      ? { label: tr('toast.fix'), run: () => useAiUi.getState().openAicm({ profileId: profileId ?? undefined, field }) }
      : undefined,
  };
  if (status === 'rate_limited' || status === 'timeout') toast.warn(title, opts);
  else toast.err(title, opts);
}
