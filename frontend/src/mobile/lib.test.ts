/** Чистая логика мобильной оболочки: перенос строк, правка строки, карта, шаги, чат. */
import { describe, expect, it } from 'vitest';
import { wrapContent, wrapLine } from './lib/wrap';
import { applySymbol, getLine, PY_SYMBOLS, replaceLine } from './lib/lineEdit';
import { childrenOf, neighborsOf, pathTo } from './lib/drill';
import { buildSteps, insertStepAfter, removeStep } from './lib/workflow';
import { chatReducer, initialChat, lastUserText, toConsent } from './lib/chat';
import { activeTabFor } from './MobileShell';
import { sampleGraph, sampleWorkflow } from './test-fixtures';

/* --------------------------------------------------------------- тесты */

describe('навигация вкладок', () => {
  it('сопоставляет студии и ?tab вкладкам', () => {
    expect(activeTabFor('hub', null)).toBe('projects');
    expect(activeTabFor('code', null)).toBe('code');
    expect(activeTabFor('blocks', null)).toBe('code');
    expect(activeTabFor('map', null)).toBe('map');
    expect(activeTabFor('exec', null)).toBe('projects');
    expect(activeTabFor('code', 'ai')).toBe('ai');
    expect(activeTabFor(null, 'inbox')).toBe('inbox');
    expect(activeTabFor(null, null)).toBeNull();
  });
});

describe('перенос строк (wrap)', () => {
  it('короткая строка — одна строка с номером', () => {
    expect(wrapLine('x = 1', 3, 40)).toEqual([{ lineNo: 3, srcLine: 3, text: 'x = 1', indent: 0, start: 0 }]);
  });
  it('продолжения без номера, с висячим отступом и по разделителю', () => {
    const rows = wrapLine('    result = compute(alpha, beta, gamma, delta)', 7, 24);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[0].lineNo).toBe(7);
    expect(rows.slice(1).every((r) => r.lineNo === null && r.srcLine === 7 && r.indent === 6)).toBe(true);
    // Склейка частей (с учётом съеденных пробелов) восстанавливает исходник.
    expect(rows.map((r) => r.text).join('').replace(/ /g, '')).toBe('result=compute(alpha,beta,gamma,delta)');
    expect(rows[1].start).toBeGreaterThan(0);
  });
  it('нумерация файла сохраняется: номера 1…N по порядку, перенос не сдвигает номера', () => {
    const src = 'a = 1\n' + 'b = "' + 'x'.repeat(60) + '"\nc = 3';
    const rows = wrapContent(src, 20);
    const numbered = rows.filter((r) => r.lineNo !== null).map((r) => r.lineNo);
    expect(numbered).toEqual([1, 2, 3]);
    expect(rows.length).toBeGreaterThan(3);
    expect(rows[rows.length - 1]).toMatchObject({ lineNo: 3, text: 'c = 3' });
  });
  it('жёсткий перенос длинного слова без разделителей', () => {
    const rows = wrapLine('y'.repeat(30), 1, 10);
    expect(rows.map((r) => r.text.length)).toEqual([10, 8, 8, 4]);
  });
});

describe('правка строки', () => {
  it('заменяет одну строку и сохраняет CRLF', () => {
    expect(replaceLine('a\r\nb\r\nc', 2, 'B')).toBe('a\r\nB\r\nc');
    expect(getLine('a\nb', 2)).toBe('b');
  });
  it('отказывает за пределами файла и для многострочного текста', () => {
    expect(() => replaceLine('a\nb', 5, 'x')).toThrow(RangeError);
    expect(() => replaceLine('a\nb', 1, 'x\ny')).toThrow('multiline');
  });
  it('панель символов: пара ставит курсор внутрь, Tab/⇤ меняют отступ', () => {
    const paren = PY_SYMBOLS.find((k) => k.label === '( )')!;
    expect(applySymbol({ text: 'print', selStart: 5, selEnd: 5 }, paren)).toEqual({ text: 'print()', selStart: 6, selEnd: 6 });
    expect(applySymbol({ text: 'ab', selStart: 0, selEnd: 2 }, paren).text).toBe('(ab)');
    const tab = PY_SYMBOLS.find((k) => k.action === 'indent')!;
    const ded = PY_SYMBOLS.find((k) => k.action === 'dedent')!;
    const ind = applySymbol({ text: 'x', selStart: 1, selEnd: 1 }, tab);
    expect(ind).toEqual({ text: '    x', selStart: 5, selEnd: 5 });
    expect(applySymbol(ind, ded)).toEqual({ text: 'x', selStart: 1, selEnd: 1 });
  });
});

describe('DrillDownList — модель', () => {
  it('уровни: проект → модули → классы/функции → методы', () => {
    const g = sampleGraph();
    expect(childrenOf(g, 'proj').map((n) => n.name)).toEqual(['app', 'core']);
    expect(childrenOf(g, 'm:b').map((n) => n.name)).toEqual(['Calc']);
    expect(childrenOf(g, 'c:Calc').map((n) => n.name)).toEqual(['add']);
    expect(pathTo(g, 'f:add').map((n) => n.name)).toEqual(['calc', 'core', 'Calc', 'add']);
  });
  it('соседи: без CONTAINS, IMPORTS поглощается DEPENDS_ON, дубли CALLS свёрнуты', () => {
    const g = sampleGraph();
    const a = neighborsOf(g, 'm:a');
    expect(a.outgoing.map((x) => `${x.kind}:${x.node.name}`)).toEqual(['DEPENDS_ON:core']);
    const f = neighborsOf(g, 'f:main');
    expect(f.outgoing).toHaveLength(1);
    expect(f.outgoing[0].count).toBe(2);
    expect(neighborsOf(g, 'f:add').incoming[0].node.name).toBe('main');
  });
});

describe('StepListEditor — модель', () => {
  it('ветки с отступом и меткой порта; слияние — строка-ссылка', () => {
    const rows = buildSteps(sampleWorkflow());
    expect(rows.map((r) => `${r.depth}:${r.id}${r.branch ? `@${r.branch}` : ''}${r.ref ? '*' : ''}`)).toEqual([
      '0:start', '0:check', '1:yes@true', '1:end', '1:no@false', '1:end*',
    ]);
  });
  it('вставка в цепочку и удаление с переподключением 1→1', () => {
    const wf = sampleWorkflow();
    const { wf: ins, id: midId } = insertStepAfter(wf, 'start', 'Log', 'mid');
    expect(midId).toBe('log');
    expect(ins.edges.some((e) => e.source === 'start' && e.target === midId)).toBe(true);
    expect(ins.edges.some((e) => e.source === midId && e.target === 'check')).toBe(true);
    const back = removeStep(ins, midId);
    expect(back.edges.some((e) => e.source === 'start' && e.target === 'check')).toBe(true);
    expect(back.nodes.find((n) => n.id === midId)).toBeUndefined();
  });
});

describe('чат (SSE) — редьюсер', () => {
  it('meta → delta → done собирает ответ, стоп помечает его', () => {
    let s = chatReducer(initialChat, { type: 'send', id: 'u1', text: 'привет' });
    expect(s.streaming).toBe(true);
    s = chatReducer(s, { type: 'event', event: { event: 'meta', data: { request_id: 'r1', model: 'm', profile_name: 'P', kind: 'local' } } as never });
    s = chatReducer(s, { type: 'event', event: { event: 'delta', data: { text: 'Здра' } } as never });
    s = chatReducer(s, { type: 'event', event: { event: 'delta', data: { text: 'вствуй' } } as never });
    expect(s.requestId).toBe('r1');
    expect(s.messages[1].text).toBe('Здравствуй');
    const stopped = chatReducer(s, { type: 'stopped' });
    expect(stopped.streaming).toBe(false);
    expect(stopped.messages[1].stopped).toBe(true);
    const done = chatReducer(s, { type: 'event', event: { event: 'done', data: { text: '', proposals: [] } } as never });
    expect(done.streaming).toBe(false);
    expect(lastUserText(done)).toBe('привет');
  });
  it('consent_required → лист согласия (стоимость-объект с пометкой)', () => {
    const s = chatReducer(
      { ...initialChat, streaming: true },
      { type: 'event', event: { event: 'consent_required', data: { destination: 'api.example', profile_id: 'p1', model: 'x', items: [{ type: 'file', ref: 'a.py', tokens: 10 }, { type: 'file', ref: 'b.py', tokens: 5 }], cost: { cost_usd: null, note: 'бесплатно' } } } as never },
    );
    expect(s.streaming).toBe(false);
    expect(s.consent).toMatchObject({ type: 'consent', destination: 'api.example', inputTokens: 15, cost: null, costNote: 'бесплатно', profileId: 'p1' });
    expect(chatReducer(s, { type: 'retry' }).consent).toBeNull();
  });
  it('toConsent для резерва: причина и retry_after', () => {
    const c = toConsent('fallback', { profile: 'reserve', reason: 'rate_limit', retry_after: 12, same_service: true });
    expect(c).toMatchObject({ type: 'fallback', profileId: 'reserve', reason: 'rate_limit', retryAfter: 12, sameService: true });
  });
});
