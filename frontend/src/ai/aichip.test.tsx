/**
 * AiChip: реальный статус /ai/status — профиль·модель с тоном, «AI отключён», «AI не подключён», «На резерве».
 * Окна рисует AiHost (в приложении он смонтирован в корневом layout), поэтому тест монтирует его рядом с чипом.
 */
const ChipWithHost = () => (
  <>
    <AiChip />
    <AiHost />
  </>
);
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { AiChip } from '../shell/AiChip';
import { AiHost } from './AiHost';
import { useAiUi } from './store';
import { OR, mockAi, profile, renderAi } from './testing';

beforeEach(() => act(() => useAiUi.setState({ aicmOpen: false, quickSwitchOpen: false, fallback: null })));

describe('AiChip', () => {
  it('подключено: профиль · модель, щелчок — быстрый переключатель', async () => {
    mockAi();
    renderAi(<ChipWithHost />);
    await waitFor(() => expect(screen.getByTestId('ai-chip')).toHaveAttribute('data-status', 'ok'));
    expect(screen.getByTestId('ai-chip')).toHaveTextContent('Основной · mistralai/codestral-2508');
    fireEvent.click(screen.getByTestId('ai-chip'));
    expect(await screen.findByTestId('quickswitch')).toBeInTheDocument();
  });

  it('ошибка подключения видна в чипе (неверный ключ)', async () => {
    mockAi({}, { profiles: [profile({ id: 'aip_or', status: 'invalid_key' })] });
    renderAi(<AiChip />);
    await waitFor(() => expect(screen.getByTestId('ai-chip')).toHaveAttribute('data-status', 'invalid_key'));
    expect(screen.getByTestId('ai-chip')).toHaveTextContent('неверный ключ');
  });

  it('AI отключён и AI не подключён (щелчок открывает AICM)', async () => {
    mockAi({}, { enabled: false });
    const r = renderAi(<AiChip />);
    await waitFor(() => expect(screen.getByTestId('ai-chip')).toHaveAttribute('data-status', 'disabled'));
    expect(screen.getByTestId('ai-chip')).toHaveTextContent('AI отключён');
    r.unmount();
    mockAi({}, { profiles: [], active: null });
    renderAi(<ChipWithHost />);
    await waitFor(() => expect(screen.getByTestId('ai-chip')).toHaveAttribute('data-status', 'unconfigured'));
    fireEvent.click(screen.getByTestId('ai-chip'));
    expect(useAiUi.getState().aicmOpen).toBe(true);
  });

  it('на резерве — отметка в индикаторе', async () => {
    mockAi({}, { profiles: [OR] });
    act(() => useAiUi.getState().setFallback({ profileName: 'Локально', reason: 'rate_limited' }));
    renderAi(<AiChip />);
    await waitFor(() => expect(screen.getByTestId('ai-chip')).toHaveTextContent('На резерве · Локально'));
  });
});
