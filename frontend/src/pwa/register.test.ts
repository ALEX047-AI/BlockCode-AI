import { afterEach, describe, expect, it, vi } from 'vitest';
import { __resetPwaForTests, canRegister, onUpdateAvailable, watchRegistration } from './register';

afterEach(() => __resetPwaForTests());

function fakeWorker(state = 'installing') {
  const handlers: (() => void)[] = [];
  return {
    state,
    postMessage: vi.fn(),
    addEventListener: (_t: 'statechange', fn: () => void) => handlers.push(fn),
    fire(next: string) {
      this.state = next;
      handlers.forEach((h) => h());
    },
  };
}

function fakeReg() {
  const handlers: (() => void)[] = [];
  return {
    waiting: null as ReturnType<typeof fakeWorker> | null,
    installing: null as ReturnType<typeof fakeWorker> | null,
    addEventListener: (_t: 'updatefound', fn: () => void) => handlers.push(fn),
    found() {
      handlers.forEach((h) => h());
    },
  };
}

function fakeContainer() {
  const handlers: (() => void)[] = [];
  return { addEventListener: (_t: 'controllerchange', fn: () => void) => handlers.push(fn), change: () => handlers.forEach((h) => h()) };
}

describe('регистрация SW', () => {
  it('только production, безопасный контекст и поддержка браузером', () => {
    expect(canRegister({ prod: true, secure: true, supported: true, disabled: false })).toBe(true);
    expect(canRegister({ prod: false, secure: true, supported: true, disabled: false })).toBe(false);
    expect(canRegister({ prod: true, secure: false, supported: true, disabled: false })).toBe(false);
    expect(canRegister({ prod: true, secure: true, supported: false, disabled: false })).toBe(false);
    expect(canRegister({ prod: true, secure: true, supported: true, disabled: true })).toBe(false);
  });
});

describe('обновления', () => {
  it('новая версия объявляется и активируется только по действию пользователя', () => {
    const reg = fakeReg();
    const container = fakeContainer();
    const reload = vi.fn();
    const seen = vi.fn();
    onUpdateAvailable(seen);
    watchRegistration(reg, () => true, reload, container);
    const w = fakeWorker();
    reg.installing = w;
    reg.found();
    w.fire('installed');
    expect(seen).toHaveBeenCalledTimes(1);
    expect(w.postMessage).not.toHaveBeenCalled();
    const apply = seen.mock.calls[0][0] as () => void;
    apply();
    expect(w.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    container.change();
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('первая установка (нет контроллера) не показывает уведомление', () => {
    const reg = fakeReg();
    const seen = vi.fn();
    onUpdateAvailable(seen);
    watchRegistration(reg, () => false, vi.fn(), fakeContainer());
    const w = fakeWorker();
    reg.installing = w;
    reg.found();
    w.fire('installed');
    expect(seen).not.toHaveBeenCalled();
  });
  it('ожидающая версия при загрузке объявляется сразу и подписчику, пришедшему позже', () => {
    const reg = fakeReg();
    reg.waiting = fakeWorker('installed');
    watchRegistration(reg, () => true, vi.fn(), fakeContainer());
    const late = vi.fn();
    onUpdateAvailable(late);
    expect(late).toHaveBeenCalledTimes(1);
  });
  it('смена контроллера без запроса пользователя не перезагружает страницу', () => {
    const reg = fakeReg();
    const container = fakeContainer();
    const reload = vi.fn();
    watchRegistration(reg, () => true, reload, container);
    container.change();
    expect(reload).not.toHaveBeenCalled();
  });
});
