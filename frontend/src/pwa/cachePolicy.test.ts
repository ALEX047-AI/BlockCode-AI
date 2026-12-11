import { describe, expect, it } from 'vitest';
import {
  cacheName,
  isApiPath,
  isAppNavigation,
  isStaleCache,
  precacheList,
  shouldCacheRequest,
  shouldStoreResponse,
  type PolicyContext,
} from './cachePolicy';

const root: PolicyContext = { origin: 'http://127.0.0.1:8765', base: '/' };
const app: PolicyContext = { origin: 'https://blockcode-ai.example', base: '/app/' };
const get = (url: string, extra: Partial<{ method: string; mode: string }> = {}) => ({ url, method: 'GET', mode: 'cors', ...extra });
const headers = (h: Record<string, string>) => ({ get: (n: string) => h[n.toLowerCase()] ?? null });

describe('кеш service worker: запросы', () => {
  it('хешированные ассеты сборки кешируются', () => {
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/index-BfC3x9aZ.js'), root)).toBe(true);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/index-a1b2c3d4.css'), root)).toBe(true);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/ibm-plex-sans-cyrillic-400-normal-Dq3yIdCm.woff2'), root)).toBe(true);
    expect(shouldCacheRequest(get('https://blockcode-ai.example/app/assets/monaco-D1x2y3z4.js'), app)).toBe(true);
  });
  it('иконки, manifest, offline-страница и медиа Blockly кешируются', () => {
    for (const p of ['icons/icon-192.png', 'manifest.webmanifest', 'offline.html', 'favicon.svg', 'blockly-media/sprites.png']) {
      expect(shouldCacheRequest(get(`https://blockcode-ai.example/app/${p}`), app)).toBe(true);
    }
  });
  it('API никогда не кешируется — ни в корне, ни при базовом пути /app/', () => {
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/api/v2/projects'), root)).toBe(false);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/api/health'), root)).toBe(false);
    expect(shouldCacheRequest(get('https://blockcode-ai.example/api/v2/projects/calc/files/content?path=main.py'), app)).toBe(false);
    expect(shouldCacheRequest(get('https://blockcode-ai.example/app/api/v2/settings'), app)).toBe(false);
    expect(isApiPath('/api')).toBe(true);
    expect(isApiPath('/api/v2/ai/status')).toBe(true);
    expect(isApiPath('/assets/api-AbCdEf12.js')).toBe(false);
  });
  it('не GET, навигации, чужие источники и запросы с параметрами не кешируются', () => {
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/index-BfC3x9aZ.js', { method: 'POST' }), root)).toBe(false);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/', { mode: 'navigate' }), root)).toBe(false);
    expect(shouldCacheRequest(get('https://cdn.example/assets/index-BfC3x9aZ.js'), root)).toBe(false);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/index-BfC3x9aZ.js?v=1'), root)).toBe(false);
  });
  it('HTML страниц, нехешированные файлы и пути вне базового пути не кешируются', () => {
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/index.html'), root)).toBe(false);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/sw.js'), root)).toBe(false);
    expect(shouldCacheRequest(get('http://127.0.0.1:8765/assets/index.js'), root)).toBe(false);
    expect(shouldCacheRequest(get('https://blockcode-ai.example/assets/index-BfC3x9aZ.js'), app)).toBe(false);
    expect(shouldCacheRequest(get('https://blockcode-ai.example/site/assets/site-BfC3x9aZ.css'), app)).toBe(false);
    expect(shouldCacheRequest(get('not a url'), root)).toBe(false);
  });
});

describe('кеш service worker: ответы', () => {
  it('сохраняется только полный успешный ответ своего источника', () => {
    expect(shouldStoreResponse({ status: 200, type: 'basic', headers: headers({}) })).toBe(true);
    expect(shouldStoreResponse({ status: 206, type: 'basic', headers: headers({}) })).toBe(false);
    expect(shouldStoreResponse({ status: 404, type: 'basic', headers: headers({}) })).toBe(false);
    expect(shouldStoreResponse({ status: 0, type: 'opaque', headers: headers({}) })).toBe(false);
    expect(shouldStoreResponse({ status: 200, type: 'cors', headers: headers({}) })).toBe(false);
  });
  it('приватные ответы не сохраняются', () => {
    expect(shouldStoreResponse({ status: 200, type: 'basic', headers: headers({ 'cache-control': 'no-store' }) })).toBe(false);
    expect(shouldStoreResponse({ status: 200, type: 'basic', headers: headers({ 'cache-control': 'private, max-age=60' }) })).toBe(false);
    expect(shouldStoreResponse({ status: 200, type: 'basic', headers: headers({ 'set-cookie': 'sid=1' }) })).toBe(false);
    expect(shouldStoreResponse({ status: 200, type: 'basic', headers: headers({ vary: 'Cookie' }) })).toBe(false);
  });
});

describe('навигация и версии кеша', () => {
  it('навигации приложения обрабатываются, API и сайт — нет', () => {
    expect(isAppNavigation('http://127.0.0.1:8765/p/calc/code', root)).toBe(true);
    expect(isAppNavigation('http://127.0.0.1:8765/', root)).toBe(true);
    expect(isAppNavigation('http://127.0.0.1:8765/site/docs/', root)).toBe(false);
    expect(isAppNavigation('http://127.0.0.1:8765/api/v2/projects/calc/export', root)).toBe(false);
    expect(isAppNavigation('https://blockcode-ai.example/app/p/x/map', app)).toBe(true);
    expect(isAppNavigation('https://blockcode-ai.example/app', app)).toBe(true);
    expect(isAppNavigation('https://blockcode-ai.example/docs/', app)).toBe(false);
    expect(isAppNavigation('https://other.example/app/', app)).toBe(false);
  });
  it('предварительный кеш — только оболочка offline', () => {
    expect(precacheList(['index.html', 'offline.html', 'manifest.webmanifest', 'icons/icon-192.png', 'assets/index-AbCdEf12.js', 'sw.js']))
      .toEqual(['icons/icon-192.png', 'manifest.webmanifest', 'offline.html']);
  });
  it('старые кеши удаляются, чужие не трогаются', () => {
    const cur = cacheName('abc');
    expect(isStaleCache(cacheName('old'), cur)).toBe(true);
    expect(isStaleCache(cur, cur)).toBe(false);
    expect(isStaleCache('other-cache', cur)).toBe(false);
  });
});
