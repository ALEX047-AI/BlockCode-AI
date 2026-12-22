/** Онбординг: 7 шагов, Далее/Назад, смена языка на лету, «Пропустить» сохраняет onboarding_done. */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import OnboardingPage, { ONBOARDING_STEPS } from './index';
import { useUiStore } from '../../state/ui';
import { jsonResponse, mockFetch } from '../../test-utils';

function renderOnboarding() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/onboarding']}>
        <Routes>
          <Route path="/onboarding" element={<OnboardingPage />} />
          <Route path="/" element={<div data-testid="hub">hub</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Onboarding', () => {
  afterEach(() => {
    act(() => {
      useUiStore.getState().setLanguage('ru');
      useUiStore.setState({ onboardingDone: false, pendingSync: false });
    });
  });

  it('3 шага: язык на первом шаге применяется сразу, Далее/Назад, последний шаг открывает демо', () => {
    mockFetch({ 'GET /api/v2/projects': () => jsonResponse([]) });
    renderOnboarding();
    expect(ONBOARDING_STEPS).toHaveLength(3);
    expect(screen.getByText('Шаг 1 из 3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /English/ }));
    expect(useUiStore.getState().language).toBe('en');
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('onb-next'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('How the workspace will look');
    fireEvent.click(screen.getByRole('button', { name: /Back/ }));
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('onb-next'));
    fireEvent.click(screen.getByTestId('onb-next'));
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Where do we start?');
    expect(screen.getByTestId('onb-finish')).toHaveTextContent('Go to Block Studio');
  });

  it('«Пропустить» отмечает onboarding_done на сервере и ведёт в Hub', async () => {
    const calls = mockFetch({
      'GET /api/v2/projects': () => jsonResponse([]),
      'PUT /api/v2/settings': (c) => jsonResponse(c.body),
    });
    renderOnboarding();
    fireEvent.click(screen.getByTestId('onb-skip'));
    expect(await screen.findByTestId('hub')).toBeInTheDocument();
    const put = calls.find((c) => c.method === 'PUT');
    expect(put?.body).toMatchObject({ onboarding_done: true, privacy: { telemetry: false } });
    await waitFor(() => expect(useUiStore.getState().pendingSync).toBe(false));
    expect(useUiStore.getState().onboardingDone).toBe(true);
  });
});
