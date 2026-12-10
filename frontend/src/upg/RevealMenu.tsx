/**
 * RevealMenu («Показать в…»): все проекции сущности; недоступные — неактивны с причиной.
 */
import { useTranslation } from 'react-i18next';
import { Activity, AppWindow, Blocks, Bot, Code, Map as MapIcon } from 'lucide-react';
import { Menu, type MenuEntry } from '../ds';
import type { LucideIcon } from '../ds/Icon';
import type { UPGGraph } from '../api/types';
import type { Projection } from '../state/types';
import { availability, reveal } from './reveal';
import { toast } from '../state/notifications';

export interface ProjectionMeta {
  id: Projection;
  icon: LucideIcon;
  labelKey: string;
  kbd?: string;
}

export const PROJECTIONS: readonly ProjectionMeta[] = [
  { id: 'code', icon: Code, labelKey: 'reveal.in.code', kbd: 'F4' },
  { id: 'map', icon: MapIcon, labelKey: 'reveal.in.map', kbd: 'Alt F7' },
  { id: 'blocks', icon: Blocks, labelKey: 'reveal.in.blocks', kbd: 'Alt B' },
  { id: 'exec', icon: Activity, labelKey: 'reveal.in.exec', kbd: 'Alt T' },
  { id: 'agents', icon: Bot, labelKey: 'reveal.in.agents' },
  { id: 'app', icon: AppWindow, labelKey: 'reveal.in.app' },
];

export interface RevealMenuProps {
  entityId: string;
  graph: UPGGraph | null;
  pid: string;
  position: { x: number; y: number };
  onClose: () => void;
}

/** Пункты меню проекций (используется и в инспекторе, и в палитре). */
export function useRevealItems(entityId: string, graph: UPGGraph | null, pid: string): MenuEntry[] {
  const { t } = useTranslation();
  return PROJECTIONS.map((p) => {
    const a = availability(p.id, entityId, graph);
    return {
      id: p.id,
      icon: p.icon,
      label: t(p.labelKey),
      kbd: p.kbd,
      disabled: a !== true,
      reason: a === true ? undefined : t(a, { defaultValue: a }),
      onSelect: () => {
        void reveal(entityId, p.id, { pid, graph }).then((r) => {
          if (!r.ok) toast.warn(t('reveal.failed'), { message: t(r.reason, { defaultValue: r.reason }) });
        });
      },
    };
  });
}

export function RevealMenu({ entityId, graph, pid, position, onClose }: RevealMenuProps) {
  const { t } = useTranslation();
  const items = useRevealItems(entityId, graph, pid);
  return <Menu items={[{ id: 'g', group: t('reveal.showIn') }, ...items]} onClose={onClose} position={position} label={t('reveal.showIn')} />;
}
