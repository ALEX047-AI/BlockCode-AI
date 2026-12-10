/** Очередь доставки событий оболочки: Run до загрузки студии исполнения не теряется. */
import { BC_EVENTS, clearQueuedBcEvents, emitBcEvent, onBcEvent } from './events';

afterEach(() => clearQueuedBcEvents());

describe('events: очередь runRequest', () => {
  it('событие без подписчика доставляется первому подписчику один раз', () => {
    expect(emitBcEvent(BC_EVENTS.runRequest, { projectId: 'p1', entry: 'main.py' })).toBe(false);
    const got: string[] = [];
    const off = onBcEvent(BC_EVENTS.runRequest, (d) => got.push(d.projectId));
    expect(got).toEqual(['p1']);
    const off2 = onBcEvent(BC_EVENTS.runRequest, (d) => got.push(`second:${d.projectId}`));
    expect(got).toEqual(['p1']);
    off();
    off2();
  });

  it('с подписчиком событие не ставится в очередь', () => {
    const got: string[] = [];
    const off = onBcEvent(BC_EVENTS.runRequest, (d) => got.push(d.projectId));
    expect(emitBcEvent(BC_EVENTS.runRequest, { projectId: 'p2' })).toBe(true);
    off();
    const late: string[] = [];
    const off2 = onBcEvent(BC_EVENTS.runRequest, (d) => late.push(d.projectId));
    expect(got).toEqual(['p2']);
    expect(late).toEqual([]);
    off2();
  });

  it('прочие события не ставятся в очередь', () => {
    emitBcEvent(BC_EVENTS.openQuickSwitch, {});
    const got: number[] = [];
    const off = onBcEvent(BC_EVENTS.openQuickSwitch, () => got.push(1));
    expect(got).toEqual([]);
    off();
  });
});
