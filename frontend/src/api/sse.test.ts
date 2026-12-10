/** SSE-парсер: куски на границах, CRLF, многострочные data, комментарии, flush; streamSse поверх fetch. */
import { SseParser, streamSse } from './sse';

describe('SseParser', () => {
  it('собирает события из кусков, разрезанных в произвольных местах', () => {
    const p = new SseParser();
    const text = 'event: start\ndata: {"run_id":"r1"}\n\nevent: stdout\ndata: hello\n\n';
    const out = [];
    for (const ch of text) out.push(...p.feed(ch));
    expect(out).toEqual([
      { event: 'start', data: '{"run_id":"r1"}' },
      { event: 'stdout', data: 'hello' },
    ]);
  });

  it('поддерживает CRLF/CR, многострочные data, комментарии и id', () => {
    const p = new SseParser();
    const out = [
      ...p.feed(': keep-alive\r\nid: 7\r\ndata: строка 1\r\ndata: строка 2\r'),
      ...p.feed('\n\r\n'),
      ...p.feed('data:без пробела\n\n'),
    ];
    expect(out).toEqual([
      { event: 'message', data: 'строка 1\nстрока 2', id: '7' },
      { event: 'message', data: 'без пробела', id: '7' },
    ]);
  });

  it('flush отдаёт последнее событие без завершающей пустой строки', () => {
    const p = new SseParser();
    expect(p.feed('event: end\ndata: {"ok":true}')).toEqual([]);
    expect(p.flush()).toEqual([{ event: 'end', data: '{"ok":true}' }]);
  });
});

describe('streamSse', () => {
  it('разбирает JSON в data и завершается по концу потока', async () => {
    const enc = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(enc.encode('event: delta\ndata: {"text":"При'));
        c.enqueue(enc.encode('вет"}\n\nevent: done\ndata: {"text":"Привет"}\n\n'));
        c.close();
      },
    });
    globalThis.fetch = (async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })) as typeof fetch;
    const events: { event: string; data: unknown }[] = [];
    await streamSse('/projects/p/ai/chat', { body: {}, onEvent: (e) => events.push(e) });
    expect(events).toEqual([
      { event: 'delta', data: { text: 'Привет' } },
      { event: 'done', data: { text: 'Привет' } },
    ]);
  });
});
