/**
 * Страницы входа, регистрации и восстановления доступа (облачный режим). Маршруты /login, /register, /reset.
 * Восстановление по почте показывается только при настроенном на сервере SMTP; иначе — честное
 * сообщение и инструкция для администратора. Сброс по одноразовому токену доступен всегда.
 */
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Blocks, CircleCheck, LogIn, Mail, UserPlus } from 'lucide-react';
import { Banner, Button, Chip, Icon, Input, Note } from '../ds';
import { isApiError } from '../api/errors';
import { authApi, hardNavigate, safeNext, useAuthStore } from './auth';
import { useAt, type AT } from './i18n';
import './account.css';

/** Понятное сообщение об ошибке API учётных записей. */
export function accountError(at: AT, e: unknown): string {
  if (isApiError(e)) {
    if (e.code === 'rate_limited') {
      const d = e.details as { retry_after?: number } | null;
      return at('errors.rate_limited', { seconds: d?.retry_after ?? 60 });
    }
    const known = ['invalid_credentials', 'email_taken', 'invalid_email', 'weak_password', 'invalid_name',
      'invalid_password', 'invalid_reset_token', 'registration_closed'];
    if (known.includes(e.code)) {
      // Для слабого пароля сервер даёт конкретную причину (длина, совпадение с email)
      return e.code === 'weak_password' && e.message ? e.message : at(`errors.${e.code}`);
    }
    return e.message || at('errors.generic');
  }
  return at('errors.generic');
}

export function AuthCard({ title, subtitle, icon, children, footer }: {
  title: string;
  subtitle?: ReactNode;
  icon: typeof LogIn;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const at = useAt();
  return (
    <div className="bc-auth">
      <div className="bc-auth__card" role="main">
        <div className="bc-auth__brand">
          <Icon icon={Blocks} size={20} />
          <span>{at('brand')}</span>
          <Chip>{at('cloudBadge')}</Chip>
        </div>
        <h1 className="bc-auth__title">
          <Icon icon={icon} size={20} />
          {title}
        </h1>
        {subtitle && <p className="bc-auth__subtitle">{subtitle}</p>}
        {children}
        {footer && <div className="bc-auth__footer">{footer}</div>}
      </div>
    </div>
  );
}

export function LoginPage() {
  const at = useAt();
  const [params] = useSearchParams();
  const expired = useAuthStore((s) => s.expired);
  const registration = useAuthStore((s) => s.system?.features.registration ?? false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await authApi.login(email.trim(), password);
      hardNavigate.go(safeNext(params.get('next')));
    } catch (err) {
      setError(accountError(at, err));
      setBusy(false);
    }
  };
  return (
    <AuthCard
      title={at('login.title')}
      subtitle={at('login.subtitle')}
      icon={LogIn}
      footer={
        <>
          {registration && (
            <span>
              {at('login.noAccount')} <Link to={`/register${params.get('next') ? `?next=${encodeURIComponent(params.get('next') as string)}` : ''}`}>{at('login.register')}</Link>
            </span>
          )}
          <Link to="/reset">{at('login.forgot')}</Link>
        </>
      }
    >
      {expired && <Banner kind="warn" title={at('login.expired')} />}
      <form className="bc-auth__form" onSubmit={(e) => void submit(e)} data-testid="login-form">
        <Input sans label={at('email')} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} name="email" />
        <Input sans label={at('password')} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} name="password" />
        {error && <Banner kind="err" title={error} />}
        <Button type="submit" variant="primary" loading={busy} icon={LogIn}>
          {at('login.submit')}
        </Button>
      </form>
    </AuthCard>
  );
}

export function RegisterPage() {
  const at = useAt();
  const [params] = useSearchParams();
  const registration = useAuthStore((s) => s.system?.features.registration ?? false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mismatch = confirm.length > 0 && confirm !== password;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      setError(at('register.mismatch'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await authApi.register(email.trim(), password, name.trim());
      hardNavigate.go(safeNext(params.get('next')));
    } catch (err) {
      setError(accountError(at, err));
      setBusy(false);
    }
  };
  const footer = (
    <span>
      {at('register.haveAccount')} <Link to="/login">{at('register.login')}</Link>
    </span>
  );
  if (!registration) {
    return (
      <AuthCard title={at('register.title')} icon={UserPlus} footer={footer}>
        <Banner kind="info" title={at('register.closed')} />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={at('register.title')} subtitle={at('register.subtitle')} icon={UserPlus} footer={footer}>
      <form className="bc-auth__form" onSubmit={(e) => void submit(e)} data-testid="register-form">
        <Input sans label={at('name')} autoComplete="name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} name="name" />
        <Input sans label={at('email')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} name="email" />
        <Input sans label={at('password')} type="password" autoComplete="new-password" required minLength={10} hint={at('register.passwordHint')} value={password} onChange={(e) => setPassword(e.target.value)} name="password" />
        <Input sans label={at('register.confirm')} type="password" autoComplete="new-password" required error={mismatch ? at('register.mismatch') : undefined} value={confirm} onChange={(e) => setConfirm(e.target.value)} name="confirm" />
        <Note>{at('register.noEmailCheck')}</Note>
        {error && <Banner kind="err" title={error} />}
        <Button type="submit" variant="primary" loading={busy} icon={UserPlus}>
          {at('register.submit')}
        </Button>
      </form>
    </AuthCard>
  );
}

export function ResetPage() {
  const at = useAt();
  const [params] = useSearchParams();
  const emailEnabled = useAuthStore((s) => s.system?.features.password_reset_email ?? false);
  const [email, setEmail] = useState('');
  const [requested, setRequested] = useState(false);
  const [token, setToken] = useState(params.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'email' | 'token' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const requestEmail = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('email');
    setError(null);
    try {
      await authApi.requestReset(email.trim());
      setRequested(true);
    } catch (err) {
      setError(accountError(at, err));
    } finally {
      setBusy(null);
    }
  };
  const confirmToken = async (e: FormEvent) => {
    e.preventDefault();
    setBusy('token');
    setError(null);
    try {
      await authApi.confirmReset(token.trim(), password);
      setDone(true);
    } catch (err) {
      setError(accountError(at, err));
    } finally {
      setBusy(null);
    }
  };
  const footer = <Link to="/login">{at('reset.toLogin')}</Link>;
  if (done) {
    return (
      <AuthCard title={at('reset.title')} icon={CircleCheck} footer={footer}>
        <Banner kind="ok" title={at('reset.done')} />
      </AuthCard>
    );
  }
  return (
    <AuthCard title={at('reset.title')} icon={Mail} footer={footer}>
      {emailEnabled ? (
        <section className="bc-auth__section">
          <h2>{at('reset.emailTitle')}</h2>
          {requested ? (
            <Banner kind="ok" title={at('reset.emailRequested')} />
          ) : (
            <form className="bc-auth__form" onSubmit={(e) => void requestEmail(e)}>
              <p className="bc-auth__subtitle">{at('reset.emailText')}</p>
              <Input sans label={at('email')} type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
              <Button type="submit" loading={busy === 'email'} icon={Mail}>
                {at('reset.emailSubmit')}
              </Button>
            </form>
          )}
        </section>
      ) : (
        <Banner kind="warn" title={at('reset.emailUnavailable')}>
          <span data-testid="reset-no-email">{at('reset.emailUnavailableText')}</span>
        </Banner>
      )}
      <section className="bc-auth__section">
        <h2>{at('reset.tokenTitle')}</h2>
        <form className="bc-auth__form" onSubmit={(e) => void confirmToken(e)} data-testid="reset-token-form">
          <p className="bc-auth__subtitle">{at('reset.tokenText')}</p>
          <Input label={at('reset.token')} autoComplete="one-time-code" required value={token} onChange={(e) => setToken(e.target.value)} name="token" />
          <Input sans label={at('reset.newPassword')} type="password" autoComplete="new-password" required minLength={10} value={password} onChange={(e) => setPassword(e.target.value)} name="new_password" />
          {error && <Banner kind="err" title={error} />}
          <Button type="submit" variant="primary" loading={busy === 'token'}>
            {at('reset.submit')}
          </Button>
        </form>
      </section>
    </AuthCard>
  );
}
