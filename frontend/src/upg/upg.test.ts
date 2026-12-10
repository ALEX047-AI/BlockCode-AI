/** BC-TC-074 (selection bus) и BC-TC-075 (reveal: переход, подсветка 2 с, история, доступность). */
import { getSelection, selectEntity, subscribeSelection, useSelectionStore } from './selection';
import {
  defaultAvailability,
  goBack,
  HIGHLIGHT_MS,
  registerProjection,
  resetRevealState,
  reveal,
  setRevealNavigator,
  useRevealStore,
} from './reveal';
import { useProjectStore } from '../state/project';
import { setMatchMedia } from '../test-utils';
import type { UPGGraph, UPGNode } from '../api/types';

function node(id: string, kind: UPGNode['kind'], extra: Partial<UPGNode> = {}): UPGNode {
  return { id, kind, name: id, qualname: id, origin: 'static_analysis', confidence: 'confirmed', ...extra } as UPGNode;
}

const graph = {
  nodes: [node('fn:evaluate', 'Function', { file: 'calculator/evaluator.py' }), node('expr:1', 'Expression')],
  edges: [],
} as unknown as UPGGraph;

let path = '/p/calc/blocks';
const navigate = vi.fn((p: string) => {
  path = p;
});

beforeEach(() => {
  resetRevealState();
  useSelectionStore.setState({ current: null });
  useProjectStore.getState().setActiveProject('calc');
  path = '/p/calc/blocks';
  navigate.mockClear();
  setRevealNavigator({ navigate, currentPath: () => path });
});

afterEach(() => {
  vi.useRealTimers();
  setMatchMedia('(prefers-reduced-motion: reduce)', false);
});

describe('selection bus (BC-TC-074)', () => {
  it('выбор публикуется с источником и доходит до подписчиков', () => {
    const seen: (string | null)[] = [];
    const off = subscribeSelection((sel) => seen.push(sel?.entityId ?? null));
    selectEntity('fn:evaluate', 'blocks');
    expect(getSelection()).toMatchObject({ entityId: 'fn:evaluate', source: 'blocks' });
    selectEntity('fn:evaluate', 'blocks'); // повтор не порождает событие
    selectEntity(null, 'code');
    off();
    selectEntity('expr:1', 'code'); // после отписки не приходит
    expect(seen).toEqual(['fn:evaluate', null]);
  });

  it('тот же id из другой студии — новое событие (синхронизация студий)', () => {
    const listener = vi.fn();
    const off = subscribeSelection(listener);
    selectEntity('fn:evaluate', 'blocks');
    selectEntity('fn:evaluate', 'code');
    expect(listener).toHaveBeenCalledTimes(2);
    expect(getSelection()?.source).toBe('code');
    off();
  });
});

describe('reveal (BC-TC-075)', () => {
  it('переходит в студию, вызывает обработчик, подсвечивает на 2 с и пишет историю', async () => {
    vi.useFakeTimers();
    const el = document.createElement('div');
    document.body.appendChild(el);
    const handler = vi.fn(() => el);
    registerProjection('code', { reveal: handler });

    const r = await reveal('fn:evaluate', 'code', { graph });
    expect(r).toEqual({ ok: true });
    expect(navigate).toHaveBeenCalledWith('/p/calc/code');
    expect(handler).toHaveBeenCalledWith('fn:evaluate');
    expect(getSelection()).toMatchObject({ entityId: 'fn:evaluate', source: 'code' });
    expect(useRevealStore.getState().highlight).toMatchObject({ entityId: 'fn:evaluate', projection: 'code', mode: 'flash' });
    expect(el.classList.contains('bc-reveal-flash')).toBe(true);
    expect(useRevealStore.getState().cameFrom?.studio).toBe('blocks');

    vi.advanceTimersByTime(HIGHLIGHT_MS + 10);
    expect(useRevealStore.getState().highlight).toBeNull();
    expect(el.classList.contains('bc-reveal-flash')).toBe(false);

    expect(goBack()).toBe(true);
    expect(navigate).toHaveBeenLastCalledWith('/p/calc/blocks');
    el.remove();
  });

  it('недоступная проекция возвращает причину и не переходит', async () => {
    const r = await reveal('expr:1', 'map', { graph });
    expect(r).toEqual({ ok: false, reason: 'reveal.reason.noMapNode' });
    expect(navigate).not.toHaveBeenCalled();
    expect(defaultAvailability('blocks', { graph, node: graph.nodes[0] })).toBe('reveal.reason.noBlocks');
    expect(defaultAvailability('code', { graph, node: graph.nodes[0] })).toBe(true);
  });

  it('отложенный reveal доставляется, когда студия регистрирует проекцию позже', async () => {
    await reveal('fn:evaluate', 'map');
    expect(useRevealStore.getState().pending).toEqual({ entityId: 'fn:evaluate', projection: 'map' });
    const handler = vi.fn(() => null);
    registerProjection('map', { reveal: handler });
    await Promise.resolve();
    expect(handler).toHaveBeenCalledWith('fn:evaluate');
    expect(useRevealStore.getState().pending).toBeNull();
  });

  it('prefers-reduced-motion — статичная рамка вместо анимации', async () => {
    setMatchMedia('(prefers-reduced-motion: reduce)', true);
    const el = document.createElement('div');
    registerProjection('code', { reveal: () => el });
    await reveal('fn:evaluate', 'code');
    expect(useRevealStore.getState().highlight?.mode).toBe('static');
    expect(el.classList.contains('bc-reveal-static')).toBe(true);
  });

  it('без открытого проекта — честный отказ', async () => {
    useProjectStore.getState().setActiveProject(null);
    expect(await reveal('fn:evaluate', 'code')).toEqual({ ok: false, reason: 'reveal.reason.noProject' });
  });
});
