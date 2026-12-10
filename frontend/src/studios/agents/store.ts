/**
 * Общее состояние Agent Studio: центр (холст) и панели дока (палитра, инспектор, журнал запуска)
 * рендерятся в разных частях дерева, поэтому черновик, выделение и запуск живут в zustand-сторе.
 * Действия, которым нужны API и QueryClient, регистрирует центр студии (поле ctl).
 */
import { create } from 'zustand';
import type { AiAvailability, Issue, NodeTypeSpec, Workflow, WorkflowRun } from './types';
import type { BottomTab } from './RunPanel';

export interface AgentsController {
  save: () => Promise<void>;
  create: () => Promise<void>;
  addDemos: () => Promise<void>;
  importFile: () => void;
  exportJson: () => void;
  requestOpen: (id: string) => void;
  requestDelete: (wf: Workflow) => void;
  openRunDialog: () => void;
  rerun: () => void;
  cancelRun: () => Promise<void>;
  decide: (approved: boolean, comment: string) => Promise<void>;
  addNodeOfType: (type: string) => void;
  focusIssue: (i: Issue) => void;
  showOnMap: () => void;
}

export interface AgentsState {
  pid: string | null;
  specs: NodeTypeSpec[];
  specsLoading: boolean;
  specsError: string | null;
  workflows: Workflow[];
  listLoading: boolean;
  activeId: string | null;
  draft: Workflow | null;
  saved: Workflow | null;
  selected: string | null;
  selectedEdge: string | null;
  issues: Issue[];
  validating: boolean;
  run: WorkflowRun | null;
  runs: WorkflowRun[];
  ai: AiAvailability;
  rightTab: 'node' | 'perms' | 'data';
  bottomTab: BottomTab;
  busy: { saving: boolean; demos: boolean; deciding: boolean; cancelling: boolean };
  ctl: AgentsController | null;
  set: (patch: Partial<AgentsState>) => void;
  setDraft: (fn: (wf: Workflow) => Workflow) => void;
  setBusy: (patch: Partial<AgentsState['busy']>) => void;
  reset: (pid: string) => void;
}

const initial = {
  pid: null,
  specs: [],
  specsLoading: true,
  specsError: null,
  workflows: [],
  listLoading: true,
  activeId: null,
  draft: null,
  saved: null,
  selected: null,
  selectedEdge: null,
  issues: [],
  validating: false,
  run: null,
  runs: [],
  ai: { ready: false, reason: null },
  rightTab: 'node' as const,
  bottomTab: 'log' as BottomTab,
  busy: { saving: false, demos: false, deciding: false, cancelling: false },
  ctl: null,
};

export const useAgents = create<AgentsState>((set) => ({
  ...initial,
  set: (patch) => set(patch),
  setDraft: (fn) => set((s) => (s.draft ? { draft: fn(s.draft) } : {})),
  setBusy: (patch) => set((s) => ({ busy: { ...s.busy, ...patch } })),
  reset: (pid) => set({ ...initial, pid }),
}));
