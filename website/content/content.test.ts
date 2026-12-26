import { describe, expect, it } from 'vitest';
import { checkUrl, makeConfig, parseDotenv } from './config.ts';
import { PAGES } from './pages.ts';
import { pageDir, pageFile, relDir, relFile } from './paths.ts';
import { LANGS, type Ctx, type Lang } from './types.ts';
import { DOCS_NAV, FOOTER, MAIN_NAV } from './ui.ts';

describe('относительные адреса', () => {
  it('между каталогами страниц', () => {
    expect(relDir('', '')).toBe('./');
    expect(relDir('', 'about/')).toBe('about/');
    expect(relDir('about/', '')).toBe('../');
    expect(relDir('docs/api/', 'docs/')).toBe('../');
    expect(relDir('docs/api/', 'docs/hotkeys/')).toBe('../hotkeys/');
    expect(relDir('en/docs/', 'docs/')).toBe('../../docs/');
    expect(relDir('docs/', 'en/docs/')).toBe('../en/docs/');
  });
  it('файлы и каталоги языков', () => {
    expect(relFile('en/docs/api/', 'assets/site.css')).toBe('../../../assets/site.css');
    expect(relFile('', 'favicon.svg')).toBe('favicon.svg');
    expect(pageDir('en', 'about/')).toBe('en/about/');
    expect(pageFile('ru', '')).toBe('index.html');
  });
});

describe('конфигурация', () => {
  it('по умолчанию — без репозитория и без внешних ссылок', () => {
    const cfg = makeConfig({});
    expect(cfg.repoUrl).toBe('');
    expect(cfg.issuesUrl).toBe('');
    expect(cfg.repoFile('README.md')).toBe('');
    expect(cfg.branch).toBe('main');
    expect(cfg.appUrl).toBe('/');
    expect(cfg.apiUrl).toBe('/api/');
    expect(cfg.downloads.linux).toBe('');
    expect(cfg.downloadsConfigured).toBe(false);
    expect(cfg.publicUrl).toBe('');
  });
  it('репозиторий из окружения — ссылки и страница Releases', () => {
    const cfg = makeConfig({ SITE_REPO_URL: 'https://github.com/example/blockcode-ai/' });
    expect(cfg.repoUrl).toBe('https://github.com/example/blockcode-ai');
    expect(cfg.downloads.linux).toBe('https://github.com/example/blockcode-ai/releases');
    expect(cfg.repoFile('README.md')).toBe(`https://github.com/example/blockcode-ai/blob/${cfg.branch}/README.md`);
  });
  it('адреса из окружения', () => {
    const cfg = makeConfig({ SITE_APP_URL: 'https://blockcode-ai.example/app/', SITE_PUBLIC_URL: 'https://blockcode-ai.example', SITE_DOWNLOAD_LINUX: 'https://blockcode-ai.example/dl/linux.zip' });
    expect(cfg.appUrl).toBe('https://blockcode-ai.example/app/');
    expect(cfg.publicUrl).toBe('https://blockcode-ai.example/');
    expect(cfg.downloads.linux).toBe('https://blockcode-ai.example/dl/linux.zip');
    expect(cfg.downloadsConfigured).toBe(true);
  });
  it('недопустимые адреса — ошибка сборки', () => {
    expect(() => checkUrl('X', 'javascript:alert(1)')).toThrow();
    expect(() => makeConfig({ SITE_APP_URL: 'app' })).toThrow();
  });
  it('разбор .env', () => {
    expect(parseDotenv('# c\nA=1\nB="x y"\n\nC\nD=\'z\'')).toEqual({ A: '1', B: 'x y', D: 'z' });
  });
});

const cfg = makeConfig({});
function render(lang: Lang, path: string): string {
  const page = PAGES.find((p) => p.path === path);
  if (!page) throw new Error(path);
  const ctx: Ctx = {
    lang, cfg,
    link: (p, h) => p + (h ? `#${h}` : ''),
    asset: (p) => p,
    shot: (n, alt) => `<img src="screens/${n}.webp" alt="${alt}">`,
  };
  return page.body[lang](ctx);
}

describe('содержимое страниц', () => {
  it('у каждой страницы есть русская и английская версии, заголовок и описание', () => {
    for (const p of PAGES) {
      for (const l of LANGS) {
        expect(p.title[l].length, `${p.path} ${l}`).toBeGreaterThan(1);
        expect(p.description[l].length, `${p.path} ${l}`).toBeGreaterThan(20);
        expect(render(l, p.path).length, `${p.path} ${l}`).toBeGreaterThan(200);
      }
    }
  });
  it('пути уникальны, все пункты меню ведут на существующие страницы', () => {
    const paths = PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
    const linked = [...MAIN_NAV.map((n) => n.path), ...DOCS_NAV.flatMap((g) => g.items.map((i) => i.path)), ...FOOTER.flatMap((f) => f.items.map((i) => i.path))];
    for (const l of linked) expect(paths).toContain(l);
  });
  it('обязательные разделы сайта и Developer Center на месте', () => {
    const required = ['', 'about/', 'features/', 'studios/', 'studios/blocks/', 'studios/code/', 'studios/map/', 'studios/exec/', 'studios/agents/', 'studios/app/',
      'demo/', 'architecture/', 'download/', 'examples/', 'changelog/', 'team/', 'contacts/', 'licenses/', 'privacy/', 'terms/',
      'docs/', 'docs/quickstart/', 'docs/user-guide/', 'docs/block-studio/', 'docs/code-studio/', 'docs/architecture-map/', 'docs/live-execution/',
      'docs/ai/', 'docs/agent-studio/', 'docs/app-builder/', 'docs/project-format/', 'docs/api/', 'docs/hotkeys/', 'docs/examples/',
      'docs/troubleshooting/', 'docs/requirements/', 'docs/limitations/'];
    for (const r of required) expect(PAGES.map((p) => p.path)).toContain(r);
  });
  it('нет выдуманных контактов, отзывов, рейтингов и процентов готовности', () => {
    for (const p of PAGES) {
      for (const l of LANGS) {
        const html = render(l, p.path);
        expect(html, p.path).not.toMatch(/mailto:|tel:|[\w.-]+@[\w-]+\.[a-z]{2,}/i);
        expect(html, p.path).not.toMatch(/отзыв|рейтинг|testimonial|rating|award|наград|сертифицирован|certified|\bготов[а-я]* на \d+\s?%|\d+\s?% готов/i);
      }
    }
  });
  it('юридические страницы помечены как черновик, лицензия — «не выбрана»', () => {
    for (const path of ['privacy/', 'terms/']) {
      expect(render('ru', path)).toContain('Черновик');
      expect(render('en', path)).toContain('Draft');
    }
    expect(render('ru', 'licenses/')).toContain('не выбрана');
    expect(render('en', 'licenses/')).toContain('has not been chosen');
    expect(render('ru', 'licenses/')).toContain('THIRD_PARTY_NOTICES.md');
  });
  it('скачивание честно сообщает, что бинарники не подписаны', () => {
    expect(render('ru', 'download/')).toContain('не подписаны');
    expect(render('en', 'download/')).toContain('not signed');
  });
});
