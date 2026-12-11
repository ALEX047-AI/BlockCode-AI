/**
 * История AI-диалога по проектам — только в памяти вкладки (без persist, без localStorage):
 * сообщения, контекст-чипы, вопрос из палитры (askAi), ожидающие решения пользователя диалоги.
 */
import { create } from 'zustand';
import type { ChatContextX, ExcludedItem, TransferEvent } from '../aiApi';
import type { ConnectionKind } from '../../api/types';

export type CtxItem =
  | { kind: 'file'; path: string; auto?: boolean }
  | { kind: 'selection'; path: string; start: number; end: number }
  | { kind: 'entity'; id: string }
  | { kind: 'graph' }
  | { kind: 'diagnostics' }
  | { kind: 'run'; runId: string };

export function ctxKey(c: CtxItem): string {
  switch (c.kind) {
    case 'file':
      return `file:${c.path}`;
    case 'selection':
      return `sel:${c.path}:${c.start}-${c.end}`;
    case 'entity':
      return `entity:${c.id}`;
    case 'run':
      return `run:${c.runId}`;
    default:
      return c.kind;
  }
}

/** Контекст запроса для backend из чипов. */
export function buildContext(items: CtxItem[]): ChatContextX {
  const ctx: ChatContextX = {};
  const files = items.filter((i): i is Extract<CtxItem, { kind: 'file' }> => i.kind === 'file').map((i) => i.path);
  if (files.length) ctx.files = Array.from(new Set(files));
  const sel = items.find((i): i is Extract<CtxItem, { kind: 'selection' }> => i.kind === 'selection');
  if (sel) ctx.selection = { path: sel.path, start_line: sel.start, end_line: sel.end };
  const ent = items.find((i): i is Extract<CtxItem, { kind: 'entity' }> => i.kind === 'entity');
  if (ent) ctx.entity_id = ent.id;
  if (items.some((i) => i.kind === 'graph')) ctx.include_graph = true;
  if (items.some((i) => i.kind === 'diagnostics')) ctx.include_diagnostics = true;
  const run = items.find((i): i is Extract<CtxItem, { kind: 'run' }> => i.kind === 'run');
  if (run) ctx.run_id = run.runId;
  return ctx;
}

export type MsgStatus = 'streaming' | 'done' | 'stopped' | 'error';

export interface ChatMsg {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  status: MsgStatus;
  model?: string;
  profileId?: string;
  profileName?: string;
  kind?: ConnectionKind;
  fallbackFrom?: string | null;
  usage?: { input_tokens?: number | null; output_tokens?: number | null } | null;
  error?: { status: string; message: string };
  proposals?: number;
  changesetId?: string;
  changesetError?: string;
  excluded?: ExcludedItem[];
  requestId?: string;
}

export type PendingDialog =
  | { type: 'consent'; data: TransferEvent; text: string }
  | { type: 'fallback'; data: TransferEvent; text: string };

export interface ProjectChat {
  messages: ChatMsg[];
  context: CtxItem[];
  /** Пользователь убрал автоматический чип текущего файла. */
  autoFileDismissed: string | null;
  pending: PendingDialog | null;
  /** Черновик сообщения: переживает перестроение панелей (смену ширины окна, режима дока, оболочки). */
  draft?: string;
}

const EMPTY: ProjectChat = { messages: [], context: [], autoFileDismissed: null, pending: null };

interface ChatState {
  chats: Record<string, ProjectChat>;
  askQueue: { question: string; entityId?: string } | null;
  get: (pid: string) => ProjectChat;
  patch: (pid: string, p: Partial<ProjectChat>) => void;
  addMessage: (pid: string, m: ChatMsg) => void;
  updateMessage: (pid: string, id: string, p: Partial<ChatMsg> | ((m: ChatMsg) => Partial<ChatMsg>)) => void;
  removeMessage: (pid: string, id: string) => void;
  addContext: (pid: string, c: CtxItem) => void;
  removeContext: (pid: string, key: string) => void;
  clear: (pid: string) => void;
  setAsk: (q: ChatState['askQueue']) => void;
}

export const useChatStore = create<ChatState>((set, get) => ({
  chats: {},
  askQueue: null,
  get: (pid) => get().chats[pid] ?? EMPTY,
  patch: (pid, p) => set((s) => ({ chats: { ...s.chats, [pid]: { ...(s.chats[pid] ?? EMPTY), ...p } } })),
  addMessage: (pid, m) => {
    const c = get().get(pid);
    get().patch(pid, { messages: [...c.messages, m] });
  },
  updateMessage: (pid, id, p) => {
    const c = get().get(pid);
    get().patch(pid, { messages: c.messages.map((m) => (m.id === id ? { ...m, ...(typeof p === 'function' ? p(m) : p) } : m)) });
  },
  removeMessage: (pid, id) => {
    const c = get().get(pid);
    get().patch(pid, { messages: c.messages.filter((m) => m.id !== id) });
  },
  addContext: (pid, item) => {
    const c = get().get(pid);
    const key = ctxKey(item);
    // Выделение и сущность — по одному; запуск — один.
    const rest = c.context.filter((x) => ctxKey(x) !== key && !(item.kind !== 'file' && x.kind === item.kind));
    get().patch(pid, { context: [...rest, item] });
  },
  removeContext: (pid, key) => {
    const c = get().get(pid);
    const removed = c.context.find((x) => ctxKey(x) === key);
    get().patch(pid, {
      context: c.context.filter((x) => ctxKey(x) !== key),
      autoFileDismissed: removed?.kind === 'file' && removed.auto ? removed.path : c.autoFileDismissed,
    });
  },
  clear: (pid) => get().patch(pid, { messages: [], pending: null }),
  setAsk: (askQueue) => set({ askQueue }),
}));

let seq = 0;
export function msgId(): string {
  return `m${Date.now().toString(36)}${(++seq).toString(36)}`;
}
