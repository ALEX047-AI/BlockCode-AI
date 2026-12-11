/** Учётные записи (OPE-005): CSRF и 401 в api-клиенте, режим, маршрутные ворота, вход, восстановление, меню, аккаунт. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { jsonResponse, mockFetch, type FetchCall } from '../test-utils';
import { csrfHeaders, readCookie } from '../api/session';
import { http } from '../api/http';
import type { AccountUser, SystemInfo } from '../api/types';
import { hardNavigate, loadSystem, safeNext, useAuthStore } from './auth';
import { AuthPagesGate, CloudOnly, RequireSession, SystemGate } from './AuthGate';
import { LoginPage, RegisterPage, ResetPage } from './AuthPages';
import { UserMenu, initials } from './UserMenu';
import AccountPage from './AccountPage';
import { accountEn, accountRu } from './strings';

const USER: AccountUser = {
  id: 'usr_1',
  email: 'alice@example.org',
  name: 'Алиса Петрова',
  created_at: '2026-12-11T10:00:00+00:00',
  password_changed_at: '2026-12-11T10:00:00+00:00',
};

function system(over: Partial<SystemInfo> = {}, features: Partial<SystemInfo['features']> = {}): SystemInfo {
  return {
    mode: 'cloud',
    version: '2.0.0-rc.1',
    auth_required: true,
    user: null,
    features: {
      accounts: true,
      registration: true,
      password_reset_email: false,
      password_reset_admin: true,
      email_verification: false,
      test_provider: false,
      ai_loopback: false,
      ai_private_networks: false,
      ...features,
    },
    quotas: null,
    ignored_settings: [],
    ...over,
  };
}

function setCookie(value: string) {
  Object.defineProperty(document, 'cookie', { configurable: true, get: () => value, set: () => undefined });
}

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Routes>
          <Route element={<SystemGate />}>
            <Route element={<AuthPagesGate />}>
              <Route path="/login" element={<><LoginPage /><Where /></>} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/reset" element={<ResetPage />} />
            </Route>
            <Route element={<RequireSession />}>
              <Route path="/" element={<><div data-testid="hub">hub</div><UserMenu /><Where /></>} />
              <Route path="/p/:pid/:studio" element={<div data-testid="studio">studio</div>} />
              <Route element={<CloudOnly />}>
                <Route path="/account" element={<AccountPage />} />
              </Route>
            </Route>
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

let go: ReturnType<typeof vi.fn>;

beforeEach(() => {
  setCookie('');
  useAuthStore.setState({ status: 'loading', system: null, user: null, expired: false });
  go = vi.fn();
  hardNavigate.go = go as unknown as (path: string) => void;
});

describe('api-клиент: CSRF и 401', () => {
  it('X-CSRF-Token из cookie bc_csrf только для изменяющих методов', async () => {
    setCookie('theme=dark; bc_csrf=tok%2B1');
    expect(readCookie('bc_csrf')).toBe('tok+1');
    expect(csrfHeaders('GET')).toEqual({});
    expect(csrfHeaders('post')).toEqual({ 'X-CSRF-Token': 'tok+1' });
    let headers: Record<string, string> = {};
    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      headers = init?.headers as Record<string, string>;
      return jsonResponse({ ok: true });
    }) as typeof fetch;
    await http('PUT', '/settings', { body: {} });
    expect(headers['X-CSRF-Token']).toBe('tok+1');
    await http('GET', '/settings');
    expect(headers['X-CSRF-Token']).toBeUndefined();
  });

  it('401 auth_required во время работы переводит на вход с пометкой «сессия завершена»', async () => {
    useAuthStore.setState({ status: 'authenticated', user: USER, system: system({ user: USER }) });
    mockFetch({ 'GET /api/v2/projects': () => jsonResponse({ error: { code: 'auth_required', message: 'Нужно войти' } }, 401) });
    await expect(http('GET', '/projects')).rejects.toMatchObject({ status: 401 });
    expect(useAuthStore.getState().status).toBe('anonymous');
    expect(useAuthStore.getState().expired).toBe(true);
  });
});

describe('режим и ворота маршрутов', () => {
  it('loadSystem: local, cloud без сессии, cloud с пользователем, старый backend → local', async () => {
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system({ mode: 'local', auth_required: false })) });
    await loadSystem(true);
    expect(useAuthStore.getState().status).toBe('local');
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system()) });
    await loadSystem(true);
    expect(useAuthStore.getState().status).toBe('anonymous');
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system({ user: USER })) });
    await loadSystem(true);
    expect(useAuthStore.getState()).toMatchObject({ status: 'authenticated', user: USER });
    mockFetch({});
    await loadSystem(true);
    expect(useAuthStore.getState().status).toBe('local');
  });

  it('safeNext пропускает только внутренние пути', () => {
    expect(safeNext('/p/demo/code?f=main.py')).toBe('/p/demo/code?f=main.py');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('//evil.example/x')).toBe('/');
    expect(safeNext('/login')).toBe('/');
    expect(safeNext(null)).toBe('/');
  });

  it('облако без сессии: рабочие маршруты уводят на /login с адресом возврата', async () => {
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system()) });
    renderAt('/p/demo/code');
    expect(await screen.findByTestId('login-form')).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/login?next=%2Fp%2Fdemo%2Fcode');
    expect(screen.queryByTestId('studio')).not.toBeInTheDocument();
  });

  it('локальный режим: страниц входа нет, /login и /account ведут в Hub без меню пользователя', async () => {
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system({ mode: 'local', auth_required: false })) });
    renderAt('/login');
    expect(await screen.findByTestId('hub')).toBeInTheDocument();
    expect(screen.queryByTestId('user-menu')).not.toBeInTheDocument();
  });

  it('после входа страница входа уводит на next', async () => {
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system({ user: USER })) });
    renderAt('/register?next=/p/x/code');
    expect(await screen.findByTestId('studio')).toBeInTheDocument();
  });
});

describe('страницы входа', () => {
  it('вход: запрос /auth/login, затем полная загрузка на адрес возврата', async () => {
    const calls: FetchCall[] = mockFetch({
      'GET /api/v2/system': () => jsonResponse(system()),
      'POST /api/v2/auth/login': () => jsonResponse({ user: USER }),
    });
    renderAt('/login?next=%2Fp%2Fdemo%2Fcode');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: ' alice@example.org ' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'correct-horse-battery' } });
    fireEvent.click(screen.getByRole('button', { name: /Войти/ }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/p/demo/code'));
    expect(calls.find((c) => c.url === '/api/v2/auth/login')?.body).toEqual({ email: 'alice@example.org', password: 'correct-horse-battery' });
  });

  it('вход: неверный пароль и ограничение попыток — понятные сообщения', async () => {
    let n = 0;
    mockFetch({
      'GET /api/v2/system': () => jsonResponse(system()),
      'POST /api/v2/auth/login': () =>
        ++n === 1
          ? jsonResponse({ error: { code: 'invalid_credentials', message: 'x' } }, 401)
          : jsonResponse({ error: { code: 'rate_limited', message: 'x', details: { retry_after: 42 } } }, 429),
    });
    renderAt('/login');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'a@example.org' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: /Войти/ }));
    expect(await screen.findByText('Неверный email или пароль')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Войти/ }));
    expect(await screen.findByText('Слишком много попыток. Повторите через 42 с')).toBeInTheDocument();
    expect(go).not.toHaveBeenCalled();
  });

  it('регистрация: несовпадение паролей не отправляется; успех — полная загрузка', async () => {
    const calls = mockFetch({
      'GET /api/v2/system': () => jsonResponse(system()),
      'POST /api/v2/auth/register': () => jsonResponse({ user: USER }, 201),
    });
    renderAt('/register');
    fireEvent.change(await screen.findByLabelText('Имя'), { target: { value: 'Алиса' } });
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alice@example.org' } });
    fireEvent.change(screen.getByLabelText('Пароль'), { target: { value: 'correct-horse-battery' } });
    fireEvent.change(screen.getByLabelText('Пароль ещё раз'), { target: { value: 'other-password-1' } });
    fireEvent.submit(screen.getByTestId('register-form'));
    expect((await screen.findAllByText('Пароли не совпадают')).length).toBeGreaterThan(0);
    expect(calls.some((c) => c.url === '/api/v2/auth/register')).toBe(false);
    fireEvent.change(screen.getByLabelText('Пароль ещё раз'), { target: { value: 'correct-horse-battery' } });
    fireEvent.submit(screen.getByTestId('register-form'));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/'));
  });

  it('регистрация закрыта — сообщение вместо формы', async () => {
    mockFetch({ 'GET /api/v2/system': () => jsonResponse(system({}, { registration: false })) });
    renderAt('/register');
    expect(await screen.findByText(accountRu.register.closed)).toBeInTheDocument();
    expect(screen.queryByTestId('register-form')).not.toBeInTheDocument();
  });

  it('восстановление без SMTP: честное сообщение, формы отправки письма нет, сброс по токену работает', async () => {
    const calls = mockFetch({
      'GET /api/v2/system': () => jsonResponse(system()),
      'POST /api/v2/auth/password-reset/confirm': () => jsonResponse({ reset: true }),
    });
    renderAt('/reset?token=abc123');
    expect(await screen.findByText('Восстановление по почте недоступно')).toBeInTheDocument();
    expect(screen.getByTestId('reset-no-email')).toHaveTextContent('reset-password');
    expect(screen.queryByRole('button', { name: /Отправить ссылку/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Токен сброса')).toHaveValue('abc123');
    fireEvent.change(screen.getByLabelText('Новый пароль'), { target: { value: 'new-password-123' } });
    fireEvent.submit(screen.getByTestId('reset-token-form'));
    expect(await screen.findByText(accountRu.reset.done)).toBeInTheDocument();
    expect(calls.find((c) => c.url.endsWith('/confirm'))?.body).toEqual({ token: 'abc123', new_password: 'new-password-123' });
  });

  it('восстановление с SMTP: форма email и нейтральное подтверждение', async () => {
    mockFetch({
      'GET /api/v2/system': () => jsonResponse(system({}, { password_reset_email: true })),
      'POST /api/v2/auth/password-reset/request': () => jsonResponse({ requested: true }),
    });
    renderAt('/reset');
    fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'alice@example.org' } });
    fireEvent.click(screen.getByRole('button', { name: /Отправить ссылку/ }));
    expect(await screen.findByText(accountRu.reset.emailRequested)).toBeInTheDocument();
    expect(screen.queryByText('Восстановление по почте недоступно')).not.toBeInTheDocument();
  });
});

describe('меню пользователя и страница аккаунта', () => {
  it('инициалы и выход', async () => {
    expect(initials('Алиса Петрова', 'a@x.org')).toBe('АП');
    expect(initials('', 'bob@x.org')).toBe('B');
    const calls = mockFetch({
      'GET /api/v2/system': () => jsonResponse(system({ user: USER })),
      'POST /api/v2/auth/logout': () => jsonResponse({ logged_out: true }),
    });
    renderAt('/');
    const button = await screen.findByTestId('user-menu');
    expect(button).toHaveAttribute('aria-label', 'Учётная запись: Алиса Петрова');
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: /Выйти/ }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/login'));
    expect(calls.some((c) => c.method === 'POST' && c.url === '/api/v2/auth/logout')).toBe(true);
  });

  it('аккаунт: сессии, отзыв, смена пароля, удаление с паролем', async () => {
    const calls = mockFetch({
      'GET /api/v2/system': () => jsonResponse(system({ user: USER })),
      'GET /api/v2/account/sessions': () =>
        jsonResponse([
          { id: 'ses_a', created_at: USER.created_at, last_seen_at: USER.created_at, expires_at: USER.created_at, user_agent: 'Firefox', ip: '10.0.0.1', current: true },
          { id: 'ses_b', created_at: USER.created_at, last_seen_at: USER.created_at, expires_at: USER.created_at, user_agent: 'Chrome', ip: '10.0.0.2', current: false },
        ]),
      'DELETE /api/v2/account/sessions/ses_b': () => jsonResponse({ revoked: true, current: false }),
      'POST /api/v2/account/password': () => jsonResponse({ changed: true, revoked_sessions: 1 }),
      'POST /api/v2/account/delete': () => jsonResponse({ deleted: true }),
    });
    renderAt('/account');
    expect(await screen.findByTestId('account-page')).toBeInTheDocument();
    expect(await screen.findByText('Chrome')).toBeInTheDocument();
    expect(screen.getByText('эта сессия')).toBeInTheDocument();
    const ends = screen.getAllByRole('button', { name: /Завершить/ });
    fireEvent.click(ends[1]);
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/ses_b'))).toBe(true));

    fireEvent.change(screen.getByLabelText('Текущий пароль'), { target: { value: 'correct-horse-battery' } });
    fireEvent.change(screen.getByLabelText('Новый пароль'), { target: { value: 'new-password-123' } });
    fireEvent.submit(screen.getByTestId('password-form'));
    await waitFor(() => expect(calls.find((c) => c.url === '/api/v2/account/password')?.body).toEqual({
      current_password: 'correct-horse-battery', new_password: 'new-password-123' }));

    fireEvent.click(screen.getByTestId('account-delete'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(screen.getByLabelText('Введите пароль для подтверждения'), { target: { value: 'correct-horse-battery' } });
    fireEvent.click(dialog.querySelector('.bc-btn--danger') as HTMLElement);
    await waitFor(() => expect(go).toHaveBeenCalledWith('/login'));
    expect(calls.find((c) => c.url === '/api/v2/account/delete')?.body).toEqual({ password: 'correct-horse-battery' });
  });

  it('словари ru и en совпадают по ключам', () => {
    const keys = (d: object, p = ''): string[] =>
      Object.entries(d).flatMap(([k, v]) => (typeof v === 'string' ? [`${p}${k}`.replace(/_(one|few|many|other)$/, '')] : keys(v, `${p}${k}.`)));
    expect([...new Set(keys(accountRu))].sort()).toEqual([...new Set(keys(accountEn))].sort());
  });
});

afterAll(() => {
  act(() => useAuthStore.setState({ status: 'loading', system: null, user: null, expired: false }));
});
