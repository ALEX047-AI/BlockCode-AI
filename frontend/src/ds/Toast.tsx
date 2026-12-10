import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Button, IconButton } from './Button';
import { useNotifications, visibleToasts } from '../state/notifications';

/**
 * Тосты справа снизу: не более 3 одновременно, ошибки не исчезают сами,
 * у каждого тоста есть действие.
 */
export function ToastViewport() {
  const { t } = useTranslation();
  const toasts = useNotifications((s) => s.toasts);
  const dismiss = useNotifications((s) => s.dismiss);
  const shown = visibleToasts(toasts);
  const hidden = toasts.length - shown.length;
  return (
    <div className="bc-toasts" role="region" aria-label={t('ds.notifications')}>
      {shown.map((toast) => (
        <div
          key={toast.id}
          className={`bc-toast bc-toast--${toast.kind}`}
          role={toast.kind === 'err' ? 'alert' : 'status'}
          aria-live={toast.kind === 'err' ? 'assertive' : 'polite'}
          data-testid="toast"
        >
          <div className="bc-toast__body">
            <div className="bc-toast__title">{toast.title}</div>
            {toast.message && <div className="bc-toast__msg">{toast.message}</div>}
          </div>
          <div className="bc-toast__actions">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                dismiss(toast.id);
                toast.action.run?.();
              }}
            >
              {toast.action.label}
            </Button>
            <IconButton icon={X} size="sm" label={t('common.close')} tooltip={false} onClick={() => dismiss(toast.id)} />
          </div>
        </div>
      ))}
      {hidden > 0 && (
        <div className="bc-faint" style={{ textAlign: 'right', pointerEvents: 'auto' }}>
          {t('ds.moreToasts', { count: hidden })}
        </div>
      )}
    </div>
  );
}
