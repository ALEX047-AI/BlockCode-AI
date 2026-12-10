/**
 * Мини-карта рабочего пространства: собственная простая схема (плагин workspace-minimap не установлен).
 * Рисует прямоугольники верхних блоков и видимую область; щелчок/перетаскивание центрирует вид.
 */
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import * as Blockly from 'blockly/core';
import { useTranslation } from 'react-i18next';

interface Box { x: number; y: number; w: number; h: number; raw: boolean }

const W = 180;
const H = 120;

export function Minimap({ workspace }: { workspace: Blockly.WorkspaceSvg | null }) {
  const { t } = useTranslation();
  const [state, setState] = useState<{ boxes: Box[]; view: Box; bounds: Box } | null>(null);
  const frame = useRef(0);

  useEffect(() => {
    if (!workspace) return;
    const update = () => {
      cancelAnimationFrame(frame.current);
      frame.current = requestAnimationFrame(() => {
        const boxes = workspace.getTopBlocks(false).map((b) => {
          const r = b.getBoundingRectangle();
          return { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top, raw: b.type === 'bc_raw_python' };
        });
        const v = workspace.getMetricsManager().getViewMetrics(true);
        const view = { x: v.left, y: v.top, w: v.width, h: v.height, raw: false };
        const all = [...boxes, view];
        const minX = Math.min(...all.map((b) => b.x));
        const minY = Math.min(...all.map((b) => b.y));
        const maxX = Math.max(...all.map((b) => b.x + b.w));
        const maxY = Math.max(...all.map((b) => b.y + b.h));
        setState({ boxes, view, bounds: { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY), raw: false } });
      });
    };
    update();
    workspace.addChangeListener(update);
    return () => {
      workspace.removeChangeListener(update);
      cancelAnimationFrame(frame.current);
    };
  }, [workspace]);

  if (!workspace || !state) return null;
  const k = Math.min(W / state.bounds.w, H / state.bounds.h);
  const tx = (x: number) => (x - state.bounds.x) * k;
  const ty = (y: number) => (y - state.bounds.y) * k;

  const centerAt = (e: ReactPointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - rect.left) / k + state.bounds.x;
    const wy = (e.clientY - rect.top) / k + state.bounds.y;
    const m = workspace.getMetricsManager().getViewMetrics(false);
    const scale = workspace.scale;
    workspace.scroll(-(wx * scale - m.width / 2), -(wy * scale - m.height / 2));
  };

  return (
    <div className="bc-minimap" aria-label={t('bcBlocks:studio.minimap')} title={t('bcBlocks:studio.minimapTitle')}>
      <svg
        width={W}
        height={H}
        role="img"
        aria-label={t('bcBlocks:studio.minimap')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          centerAt(e);
        }}
        onPointerMove={(e) => e.buttons === 1 && centerAt(e)}
      >
        {state.boxes.map((b, i) => (
          <rect key={i} x={tx(b.x)} y={ty(b.y)} width={Math.max(2, b.w * k)} height={Math.max(2, b.h * k)} className={b.raw ? 'bc-minimap__raw' : 'bc-minimap__block'} />
        ))}
        <rect x={tx(state.view.x)} y={ty(state.view.y)} width={state.view.w * k} height={state.view.h * k} className="bc-minimap__view" />
      </svg>
    </div>
  );
}
