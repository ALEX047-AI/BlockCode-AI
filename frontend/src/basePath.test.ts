import { describe, expect, it } from 'vitest';
import { docsUrl, normalizeBase, publicUrl, routerBasename, stripBase } from './basePath';

describe('базовый путь IDE', () => {
  it('нормализация', () => {
    expect(normalizeBase(undefined)).toBe('/');
    expect(normalizeBase('/')).toBe('/');
    expect(normalizeBase('app')).toBe('/app/');
    expect(normalizeBase('/app')).toBe('/app/');
    expect(normalizeBase('/app/')).toBe('/app/');
    expect(normalizeBase('/ide/v2/')).toBe('/ide/v2/');
  });
  it('basename роутера', () => {
    expect(routerBasename('/')).toBeUndefined();
    expect(routerBasename('/app/')).toBe('/app');
  });
  it('путь внутри приложения', () => {
    expect(stripBase('/p/calc/code', '/')).toBe('/p/calc/code');
    expect(stripBase('/app/p/calc/code', '/app/')).toBe('/p/calc/code');
    expect(stripBase('/app', '/app/')).toBe('/');
    expect(stripBase('/app/', '/app/')).toBe('/');
    expect(stripBase('/other', '/app/')).toBe('/other');
  });
  it('файлы public с учётом base', () => {
    expect(publicUrl('/blockly-media/', '/')).toBe('/blockly-media/');
    expect(publicUrl('blockly-media/', '/app/')).toBe('/app/blockly-media/');
  });
});

describe('адрес документации', () => {
  it('русская версия — как задано', () => {
    expect(docsUrl('ru', '/site/docs/')).toBe('/site/docs/');
  });
  it('английская версия сайта — под /en/', () => {
    expect(docsUrl('en', '/site/docs/', '')).toBe('/site/en/docs/');
    expect(docsUrl('en', 'https://blockcode-ai.example/docs/', '')).toBe('https://blockcode-ai.example/en/docs/');
  });
  it('явный адрес для английского имеет приоритет', () => {
    expect(docsUrl('en', '/site/docs/', 'https://docs.blockcode-ai.example/en/')).toBe('https://docs.blockcode-ai.example/en/');
  });
});
