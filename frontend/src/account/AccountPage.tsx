/**
 * Страница учётной записи (/account, облачный режим): профиль, смена пароля, активные сессии,
 * экспорт данных, удаление учётной записи с подтверждением паролем.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, KeyRound, LogOut, MonitorSmartphone, Trash2, UserRound } from 'lucide-react';
import { Banner, Button, Chip, Dialog, Icon, Input, SkeletonRows } from '../ds';
import { toast } from '../state/notifications';
import { authApi, hardNavigate, useAuthStore } from './auth';
import { accountError } from './AuthPages';
import { useAt } from './i18n';
import './account.css';

function Section({ title, icon, children, danger }: { title: string; icon: typeof UserRound; children: ReactNode; danger?: boolean }) {
  return (
    <section className={`bc-account__section${danger ? ' bc-account__section--danger' : ''}`}>
      <h2>
        <Icon icon={icon} size={16} />
        {title}
      </h2>
      {children}
    </section>
  );
}

function formatWhen(iso: string, lang: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(lang === 'en' ? 'en-GB' : 'ru-RU');
}

export default function AccountPage() {
  const at = useAt();
  const lang = document.documentElement.lang || 'ru';
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);
  const setAuth = useAuthStore((s) => s.set);
  const [name, setName] = useState(user?.name ?? '');
  useEffect(() => setName(user?.name ?? ''), [user?.name]);

  const saveName = useMutation({
    mutationFn: () => authApi.updateName(name.trim()),
    onSuccess: (u) => {
      setAuth({ user: u });
      toast.ok(at('account.nameSaved'));
    },
  });

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const changePassword = useMutation({
    mutationFn: () => authApi.changePassword(current, next),
    onSuccess: (r) => {
      setCurrent('');
      setNext('');
      toast.ok(at('account.passwordChanged', { count: r.revoked_sessions }));
      void qc.invalidateQueries({ queryKey: ['account', 'sessions'] });
    },
  });

  const sessions = useQuery({ queryKey: ['account', 'sessions'], queryFn: () => authApi.sessions() });
  const revoke = useMutation({
    mutationFn: (id: string) => authApi.revokeSession(id),
    onSuccess: (r) => {
      if (r.current) {
        hardNavigate.go('/login');
        return;
      }
      toast.ok(at('account.revoked'));
      void qc.invalidateQueries({ queryKey: ['account', 'sessions'] });
    },
  });

  const exportData = useMutation({ mutationFn: () => authApi.exportData() });

  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const remove = useMutation({
    mutationFn: () => authApi.deleteAccount(deletePassword),
    onSuccess: () => hardNavigate.go('/login'),
  });

  if (!user) return <div className="bc-account"><SkeletonRows rows={6} /></div>;

  const onPassword = (e: FormEvent) => {
    e.preventDefault();
    changePassword.mutate();
  };
  return (
    <div className="bc-account" data-testid="account-page">
      <header className="bc-account__head">
        <h1>{at('account.title')}</h1>
        <span className="bc-faint">{user.email}</span>
      </header>

      <Section title={at('account.profile')} icon={UserRound}>
        <form className="bc-account__row" onSubmit={(e) => { e.preventDefault(); saveName.mutate(); }}>
          <Input sans label={at('name')} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} data-testid="account-name" />
          <Button type="submit" loading={saveName.isPending} disabled={!name.trim() || name.trim() === user.name}>
            {at('account.saveName')}
          </Button>
        </form>
        <p className="bc-faint">{at('account.created', { when: formatWhen(user.created_at, lang) })}</p>
        {saveName.error && <Banner kind="err" title={accountError(at, saveName.error)} />}
      </Section>

      <Section title={at('account.password')} icon={KeyRound}>
        <form className="bc-account__form" onSubmit={onPassword} data-testid="password-form">
          <Input sans type="password" autoComplete="current-password" label={at('account.currentPassword')} value={current} onChange={(e) => setCurrent(e.target.value)} required />
          <Input sans type="password" autoComplete="new-password" label={at('account.newPassword')} minLength={10} value={next} onChange={(e) => setNext(e.target.value)} required />
          {changePassword.error && <Banner kind="err" title={accountError(at, changePassword.error)} />}
          <div>
            <Button type="submit" loading={changePassword.isPending}>{at('account.changePassword')}</Button>
          </div>
        </form>
      </Section>

      <Section title={at('account.sessions')} icon={MonitorSmartphone}>
        <p className="bc-faint">{at('account.sessionsHint')}</p>
        {sessions.isLoading && <SkeletonRows rows={2} />}
        {sessions.error && <Banner kind="err" title={accountError(at, sessions.error)} />}
        <ul className="bc-account__sessions" data-testid="session-list">
          {(sessions.data ?? []).map((s) => (
            <li key={s.id}>
              <div className="bc-account__session-main">
                <span className="bc-ellipsis" title={s.user_agent}>{s.user_agent || at('account.unknownAgent')}</span>
                {s.current && <Chip on>{at('account.thisSession')}</Chip>}
              </div>
              <span className="bc-faint bc-mono">{s.ip} · {at('account.lastSeen', { when: formatWhen(s.last_seen_at, lang) })}</span>
              <Button size="sm" variant="ghost" icon={LogOut} loading={revoke.isPending && revoke.variables === s.id} onClick={() => revoke.mutate(s.id)}>
                {at('account.revoke')}
              </Button>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={at('account.export')} icon={Download}>
        <p className="bc-faint">{at('account.exportText')}</p>
        <div>
          <Button icon={Download} loading={exportData.isPending} onClick={() => exportData.mutate()}>{at('account.exportButton')}</Button>
        </div>
        {exportData.error && <Banner kind="err" title={accountError(at, exportData.error)} />}
      </Section>

      <Section title={at('account.danger')} icon={Trash2} danger>
        <p className="bc-faint">{at('account.dangerText')}</p>
        <div>
          <Button variant="danger" icon={Trash2} onClick={() => setDeleteOpen(true)} data-testid="account-delete">{at('account.deleteButton')}</Button>
        </div>
      </Section>

      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title={at('account.deleteTitle')}
        description={at('account.dangerText')}
        dismissible={!remove.isPending}
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)}>{at('cancel')}</Button>
            <Button variant="danger" icon={Trash2} loading={remove.isPending} disabledReason={deletePassword ? undefined : at('account.deleteConfirm')} onClick={() => remove.mutate()}>
              {at('account.deleteSubmit')}
            </Button>
          </>
        }
      >
        <Input sans type="password" autoComplete="current-password" label={at('account.deleteConfirm')} value={deletePassword} onChange={(e) => setDeletePassword(e.target.value)} />
        {remove.error && <Banner kind="err" title={accountError(at, remove.error)} />}
      </Dialog>
    </div>
  );
}
