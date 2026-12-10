/** Примитивы DS: фокус, Dialog (Esc, ловушка фокуса), Toast, OptionCardGroup. */
import { useState } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Button, Dialog, OptionCardGroup, ToastViewport } from './index';
import { DEFAULT_TOAST_MS, MAX_VISIBLE_TOASTS, toast, useNotifications } from '../state/notifications';

describe('Button', () => {
  it('с disabledReason остаётся фокусируемой и не вызывает onClick', () => {
    const onClick = vi.fn();
    render(
      <Button disabledReason="Нет проекта" onClick={onClick}>
        Запустить
      </Button>,
    );
    const btn = screen.getByRole('button', { name: /Запустить/ });
    btn.focus();
    expect(btn).toHaveFocus();
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('обычная кнопка вызывает onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Ок</Button>);
    fireEvent.click(screen.getByRole('button', { name: 'Ок' }));
    expect(onClick).toHaveBeenCalledOnce();
  });
});

function DialogHarness({ onClose }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        открыть
      </button>
      <Dialog
        open={open}
        onClose={() => {
          onClose?.();
          setOpen(false);
        }}
        title="Диалог"
        footer={<button type="button">последняя</button>}
      >
        <input aria-label="поле" />
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('Esc закрывает верхний слой и возвращает фокус на кнопку-источник', () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    const trigger = screen.getByRole('button', { name: 'открыть' });
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Диалог' });
    expect(dialog).toBeInTheDocument();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('Tab с последнего элемента переводит фокус на первый (ловушка фокуса)', () => {
    render(<DialogHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'открыть' }));
    const last = screen.getByRole('button', { name: 'последняя' });
    last.focus();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
    const dialog = screen.getByRole('dialog');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });
});

describe('Toast', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useNotifications.getState().clearToasts();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('информационный тост исчезает сам, ошибка — нет', () => {
    render(<ToastViewport />);
    act(() => {
      toast.info('Сохранено');
      toast.err('Сбой');
    });
    expect(screen.getAllByTestId('toast')).toHaveLength(2);
    act(() => {
      vi.advanceTimersByTime(DEFAULT_TOAST_MS + 10);
    });
    const left = screen.getAllByTestId('toast');
    expect(left).toHaveLength(1);
    expect(left[0]).toHaveTextContent('Сбой');
    expect(left[0]).toHaveAttribute('role', 'alert');
  });

  it(`показывает не более ${MAX_VISIBLE_TOASTS} тостов, у каждого есть действие`, () => {
    render(<ToastViewport />);
    act(() => {
      for (let i = 0; i < 5; i++) toast.err(`Ошибка ${i}`);
    });
    const shown = screen.getAllByTestId('toast');
    expect(shown).toHaveLength(MAX_VISIBLE_TOASTS);
    for (const el of shown) expect(el.querySelectorAll('button').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Ещё уведомлений: 2/)).toBeInTheDocument();
  });
});

describe('OptionCardGroup', () => {
  it('стрелки перемещают выбор, выбранная карточка — aria-checked', () => {
    const onChange = vi.fn();
    render(
      <OptionCardGroup
        label="Тема"
        value="dark"
        onChange={onChange}
        options={[
          { value: 'dark', title: 'Тёмная' },
          { value: 'light', title: 'Светлая' },
        ]}
      />,
    );
    const radios = screen.getAllByRole('radio');
    expect(radios[0]).toHaveAttribute('aria-checked', 'true');
    expect(radios[1]).toHaveAttribute('tabindex', '-1');
    fireEvent.keyDown(screen.getByRole('radiogroup'), { key: 'ArrowDown' });
    expect(onChange).toHaveBeenCalledWith('light');
  });
});
