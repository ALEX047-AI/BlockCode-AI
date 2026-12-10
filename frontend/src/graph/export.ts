/**
 * Экспорт графа в SVG/PNG по модели и раскладке (без снимка DOM): узлы — прямоугольники с
 * подписями, рёбра — кривые в стиле semantic.edge. Цвета токенов разрешаются в момент экспорта.
 */
import { NODE_KINDS, edgeStyle } from './styles';
import type { Box, GraphModel, LayoutDirection, LayoutResult } from './types';

/** Разрешение var(--x) в фактический цвет темы (в тестах — как есть). */
export type ColorResolver = (cssValue: string) => string;

export function domColorResolver(root: HTMLElement = document.documentElement): ColorResolver {
  const cs = getComputedStyle(root);
  return (v) => {
    const m = /^var\((--[\w-]+)\)$/.exec(v.trim());
    if (!m) return v;
    return cs.getPropertyValue(m[1]).trim() || v;
  };
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Абсолютные координаты всех узлов. */
export function absoluteBoxes(model: GraphModel, layout: LayoutResult): Record<string, Box> {
  const out: Record<string, Box> = {};
  for (const n of model.nodes) {
    const b = layout.nodes[n.id];
    if (!b) continue;
    const g = n.group ? layout.groups[n.group] : undefined;
    out[n.id] = g ? { ...b, x: b.x + g.x, y: b.y + g.y } : b;
  }
  return out;
}

export function graphToSvg(model: GraphModel, layout: LayoutResult, direction: LayoutDirection, color: ColorResolver = (v) => v): string {
  const boxes = absoluteBoxes(model, layout);
  const all = [...Object.values(boxes), ...Object.values(layout.groups)];
  const pad = 24;
  const maxX = Math.max(100, ...all.map((b) => b.x + b.width)) + pad;
  const maxY = Math.max(60, ...all.map((b) => b.y + b.height)) + pad;
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(maxX)}" height="${Math.ceil(maxY)}" viewBox="0 0 ${Math.ceil(maxX)} ${Math.ceil(maxY)}" font-family="JetBrains Mono, monospace" font-size="12">`);
  parts.push(`<rect width="100%" height="100%" fill="${color('var(--bg)')}"/>`);
  for (const g of model.groups) {
    const b = layout.groups[g.id];
    if (!b) continue;
    parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="6" fill="none" stroke="${color('var(--line2)')}" stroke-dasharray="4 3"/>`);
    parts.push(`<text x="${b.x + 10}" y="${b.y + 18}" fill="${color('var(--fg3)')}">${esc(g.label)}</text>`);
  }
  for (const e of model.edges) {
    const s = boxes[e.source];
    const t = boxes[e.target];
    if (!s || !t) continue;
    const st = edgeStyle(e.variant, e.cycle);
    const [x1, y1, x2, y2] =
      direction === 'RIGHT'
        ? [s.x + s.width, s.y + s.height / 2, t.x, t.y + t.height / 2]
        : [s.x + s.width / 2, s.y + s.height, t.x + t.width / 2, t.y];
    const c = direction === 'RIGHT' ? `C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2},` : `C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2},`;
    parts.push(
      `<path d="M ${x1} ${y1} ${c} ${x2} ${y2}" fill="none" stroke="${color(st.stroke)}" stroke-width="${st.width}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}${st.linecap ? ` stroke-linecap="${st.linecap}"` : ''}/>`,
    );
    if (e.label) parts.push(`<text x="${(x1 + x2) / 2}" y="${(y1 + y2) / 2 - 4}" fill="${color('var(--fg3)')}" text-anchor="middle" font-size="10">${esc(e.label)}</text>`);
  }
  for (const n of model.nodes) {
    const b = boxes[n.id];
    if (!b) continue;
    const stroke = n.error ? 'var(--err)' : n.ai ? 'var(--ai)' : 'var(--line2)';
    parts.push(`<g data-id="${esc(n.id)}"><rect x="${b.x}" y="${b.y}" width="${b.width}" height="${b.height}" rx="4" fill="${color('var(--panel)')}" stroke="${color(stroke)}"${n.ai ? ' stroke-dasharray="4 3"' : ''}/>`);
    parts.push(`<rect x="${b.x + 10}" y="${b.y + 12}" width="9" height="9" rx="2" fill="${color(NODE_KINDS[n.kind].color)}"/>`);
    parts.push(`<text x="${b.x + 26}" y="${b.y + 21}" fill="${color('var(--fg)')}">${esc(n.label)}</text>`);
    if (n.sublabel) parts.push(`<text x="${b.x + 10}" y="${b.y + 38}" fill="${color('var(--fg3)')}" font-size="10.5">${esc(n.sublabel)}</text>`);
    parts.push('</g>');
  }
  parts.push('</svg>');
  return parts.join('');
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadSvg(svg: string, name: string): void {
  downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), name);
}

/** PNG из SVG через canvas (масштаб 2× для чёткости). */
export async function svgToPngBlob(svg: string, scale = 2): Promise<Blob> {
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('svg load failed'));
      img.src = url;
    });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(img.width * scale);
    canvas.height = Math.ceil(img.height * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas 2d unavailable');
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('toBlob failed'))), 'image/png'));
  } finally {
    URL.revokeObjectURL(url);
  }
}
