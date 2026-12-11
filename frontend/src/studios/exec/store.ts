/**
 * Стор Live Execution: текущий запуск, выбранное событие (курсор), фильтры, воспроизведение записи,
 * параметры запуска. Глобальный — его читают и студия, и нижние вкладки Trace/Variables/Output.
 */
import { create } from 'zustand';
import type { ExecEventKind, RunStreamEvent } from '../../api/types';
import { emptyRun, errorIndex, reduceStream, type RunMode, type RunState } from './model';

export interface RunRequest {
  projectId: string;
  entry?: string;
  at: number;
}

export interface ExecStoreState {
  run: RunState;
  /** Индекс выбранного события; null — нет. */
  cursor: number | null;
  /** Во время живого исполнения курсор следует за последним событием, пока пользователь не выбрал своё. */
  follow: boolean;
  hiddenKinds: ExecEventKind[];
  query: string;
  playing: boolean;
  speed: 1 | 2 | 4;
  modeChoice: RunMode;
  entry: string | null;
  stdin: string;
  pendingRequest: RunRequest | null;

  setRun: (run: RunState, cursor?: number | null) => void;
  setControl: (control: RunState['control']) => void;
  applyStream: (events: RunStreamEvent[]) => void;
  select: (i: number | null, manual?: boolean) => void;
  toggleKind: (k: ExecEventKind) => void;
  setHiddenKinds: (k: ExecEventKind[]) => void;
  setQuery: (q: string) => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: 1 | 2 | 4) => void;
  setModeChoice: (m: RunMode) => void;
  setEntry: (e: string | null) => void;
  setStdin: (s: string) => void;
  requestRun: (r: RunRequest | null) => void;
  reset: () => void;
}

/** По умолчанию скрыты самые частые «шумные» виды — их можно включить фильтром. */
export const DEFAULT_HIDDEN_KINDS: ExecEventKind[] = [];

export const useExecStore = create<ExecStoreState>((set) => ({
  run: emptyRun(),
  cursor: null,
  follow: true,
  hiddenKinds: DEFAULT_HIDDEN_KINDS,
  query: '',
  playing: false,
  speed: 1,
  modeChoice: 'recorded',
  entry: null,
  stdin: '',
  pendingRequest: null,

  setRun: (run, cursor) =>
    set({ run, cursor: cursor !== undefined ? cursor : run.events.length ? (errorIndex(run.events) >= 0 ? errorIndex(run.events) : 0) : null, follow: run.phase === 'running' || run.phase === 'starting', playing: false }),
  setControl: (control) => set((s) => ({ run: { ...s.run, control } })),
  applyStream: (events) =>
    set((s) => {
      let run = s.run;
      for (const ev of events) run = reduceStream(run, ev);
      let cursor = s.cursor;
      if (s.follow && run.events.length) cursor = run.events.length - 1;
      // По завершении — к ошибке, если она есть и пользователь не выбрал шаг сам.
      if (run.phase === 'done' && s.run.phase !== 'done' && s.follow) {
        const ei = errorIndex(run.events);
        cursor = ei >= 0 ? ei : run.events.length ? run.events.length - 1 : null;
      }
      return { run, cursor };
    }),
  select: (i, manual = true) => set((s) => ({ cursor: i, follow: manual ? false : s.follow })),
  toggleKind: (k) => set((s) => ({ hiddenKinds: s.hiddenKinds.includes(k) ? s.hiddenKinds.filter((x) => x !== k) : [...s.hiddenKinds, k] })),
  setHiddenKinds: (hiddenKinds) => set({ hiddenKinds }),
  setQuery: (query) => set({ query }),
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  setModeChoice: (modeChoice) => set({ modeChoice }),
  setEntry: (entry) => set({ entry }),
  setStdin: (stdin) => set({ stdin }),
  requestRun: (pendingRequest) => set({ pendingRequest }),
  reset: () => set({ run: emptyRun(), cursor: null, follow: true, playing: false }),
}));
