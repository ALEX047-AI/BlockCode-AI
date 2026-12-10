/**
 * Хост AI-модуля: подписки на события оболочки (AICM, QuickSwitch, askAi), команды Ctrl K и Ctrl Alt A,
 * окна AICM/QuickSwitch/ревью changeset. Монтируется один раз (повторные экземпляры ничего не рисуют).
 */
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/api';
import { qk } from '../api/hooks';
import type { AiStatus } from '../api/types';
import { registerCommands } from '../shell/commands';
import { BC_EVENTS, emitBcEvent, onBcEvent } from '../shell/events';
import { useProjectStore } from '../state/project';
import { toast } from '../state/notifications';
import { useAiT } from './i18n';
import { aiApi, type AiProfileX } from './aiApi';
import { aiErrorToast } from './notify';
import { invalidateAi } from './queries';
import { useAiUi } from './store';
import { useChatStore } from './assistant/chatStore';
import { AiConnectionManager } from './connection/AiConnectionManager';
import { QuickSwitch } from './connection/QuickSwitch';
import { ChangesetReviewHost } from './changeset/ChangesetReview';

let owner = 0;
let ownerSeq = 0;

export function AiHost() {
  const [me] = useState(() => ++ownerSeq);
  const [isOwner, setIsOwner] = useState(false);
  useEffect(() => {
    if (owner === 0) {
      owner = me;
      setIsOwner(true);
    }
    return () => {
      if (owner === me) owner = 0;
    };
  }, [me]);
  if (!isOwner) return null;
  return <AiHostInner />;
}

function AiHostInner() {
  const tr = useAiT();
  const qc = useQueryClient();
  const openAicm = useAiUi((s) => s.openAicm);

  useEffect(() => {
    const offs = [
      onBcEvent(BC_EVENTS.openAiConnectionManager, ({ profileId, field }) => openAicm({ profileId, field })),
      onBcEvent(BC_EVENTS.openQuickSwitch, () => openQuickSwitchSmart(qc)),
      onBcEvent(BC_EVENTS.askAi, ({ question, entityId }) => {
        const pid = useProjectStore.getState().activeProjectId;
        if (!pid) {
          toast.info(tr('ask.noProject'));
          return;
        }
        useChatStore.getState().setAsk({ question, entityId });
        emitBcEvent(BC_EVENTS.toggleRegion, { region: 'right', panelId: 'ai' });
      }),
    ];
    return () => offs.forEach((f) => f());
  }, [openAicm, qc, tr]);

  useEffect(
    () =>
      registerCommands([
        { id: 'ai.connections', title: 'ai:cmd.connections', titleKey: true, category: 'AI', keybinding: 'Ctrl+Alt+A', run: () => openAicm() },
        { id: 'ai.switchModel', title: 'ai:cmd.switchModel', titleKey: true, category: 'AI', run: () => openQuickSwitchSmart(qc) },
        { id: 'ai.testConnection', title: 'ai:cmd.test', titleKey: true, category: 'AI', run: () => void testActive(qc, tr) },
        {
          id: 'ai.openPanel',
          title: 'ai:cmd.panel',
          titleKey: true,
          category: 'AI',
          when: () => !!useProjectStore.getState().activeProjectId,
          run: () => void emitBcEvent(BC_EVENTS.toggleRegion, { region: 'right', panelId: 'ai' }),
        },
      ]),
    [openAicm, qc, tr],
  );

  return (
    <>
      <AiConnectionManager />
      <QuickSwitch />
      <ChangesetReviewHost />
    </>
  );
}

type Qc = ReturnType<typeof useQueryClient>;

/** Без профилей быстрый переключатель бесполезен — сразу открываем окно подключения. */
async function openQuickSwitchSmart(qc: Qc): Promise<void> {
  let profiles = qc.getQueryData<AiProfileX[]>(qk.aiProfiles);
  if (!profiles) {
    try {
      profiles = await qc.fetchQuery({ queryKey: qk.aiProfiles, queryFn: () => aiApi.profiles() });
    } catch {
      profiles = [];
    }
  }
  if (!profiles?.length) useAiUi.getState().openAicm({ newProvider: 'openrouter' });
  else useAiUi.getState().setQuickSwitch(true);
}

/** «AI: проверить подключение» — без генерации (не тратит токены), итог — тост с «Исправить». */
async function testActive(qc: Qc, tr: (k: string, v?: Record<string, unknown>) => string): Promise<void> {
  let st: AiStatus;
  try {
    st = await qc.fetchQuery({ queryKey: qk.aiStatus, queryFn: () => api.aiStatus() });
  } catch {
    toast.err(tr('panel.statusUnknown'));
    return;
  }
  if (!st.enabled) {
    aiErrorToast('disabled', tr('status.desc.disabled'));
    return;
  }
  const p = st.profile;
  if (!p) {
    useAiUi.getState().openAicm({ newProvider: 'openrouter' });
    return;
  }
  toast.info(tr('test.running', { name: p.name }));
  try {
    const r = await aiApi.test(p.id, { include_generation: false });
    if (r.status === 'ok') toast.ok(tr('status.title.okMs', { ms: r.latency_ms }), { message: `${p.name} · ${p.default_model}` });
    else aiErrorToast(r.status, r.stages.find((s) => s.status === 'failed')?.detail ?? undefined, p.id, p.provider);
  } catch (e) {
    toast.err(tr('test.failed'), { message: e instanceof Error ? e.message : String(e) });
  } finally {
    invalidateAi(qc);
  }
}
