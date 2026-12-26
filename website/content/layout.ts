/** HTML-каркас страницы: шапка, меню, подвал, меню Developer Center. */
import type { SiteConfig } from './config.ts';
import { pageDir, relDir, relFile } from './paths.ts';
import type { Lang, PageDef } from './types.ts';
import { DOCS_NAV, FOOTER, MAIN_NAV, UI } from './ui.ts';

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Знак продукта (из дизайна: два залитых и два контурных квадрата; лавандовый — AI). */
export function markSvg(size = 22): string {
  return `<svg class="mark" width="${size}" height="${size}" viewBox="0 0 18 18" aria-hidden="true" focusable="false">`
    + '<rect class="mark__fill" x="1" y="1" width="7" height="7"/>'
    + '<rect class="mark__line" x="10.75" y="1.75" width="5.5" height="5.5"/>'
    + '<rect class="mark__line" x="1.75" y="10.75" width="5.5" height="5.5"/>'
    + '<rect class="mark__ai" x="10" y="10" width="7" height="7"/></svg>';
}

const ICONS = {
  sun: '<circle cx="9" cy="9" r="3.2"/><path d="M9 1.8v1.8M9 14.4v1.8M1.8 9h1.8M14.4 9h1.8M3.9 3.9l1.3 1.3M12.8 12.8l1.3 1.3M3.9 14.1l1.3-1.3M12.8 5.2l1.3-1.3"/>',
  moon: '<path d="M15 10.6A6.5 6.5 0 0 1 7.4 3a6.5 6.5 0 1 0 7.6 7.6z"/>',
  menu: '<path d="M2.5 5h13M2.5 9h13M2.5 13h13"/>',
  ext: '<path d="M7 3.5H3.5v11h11V11M10 3.5h4.5V8M14.5 3.5 8 10"/>',
  globe: '<circle cx="9" cy="9" r="6.8"/><path d="M2.2 9h13.6M9 2.2c2 2 2.8 4.3 2.8 6.8S11 13.8 9 15.8C7 13.8 6.2 11.5 6.2 9S7 4.2 9 2.2z"/>',
};

export function icon(name: keyof typeof ICONS, cls = 'ico'): string {
  return `<svg class="${cls}" width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name]}</svg>`;
}

/** Внешняя ссылка: новая вкладка, rel=noopener, пометка для скринридеров. Без адреса — просто текст. */
export function ext(lang: Lang, href: string, text: string): string {
  if (!href) return `<span>${text}</span>`;
  return `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${text}<span class="sr-only"> ${UI[lang].newTab}</span>${icon('ext', 'ico ico--ext')}</a>`;
}

export interface RenderInput {
  page: PageDef;
  lang: Lang;
  cfg: SiteConfig;
  body: string;
  css: string[];
  js: string;
}

const THEME_INIT = "(function(){try{var t=localStorage.getItem('bc-site-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia&&window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.setAttribute('data-theme',t)}catch(e){}})();";

function docsSidebar(page: PageDef, lang: Lang, here: string): string {
  const groups = DOCS_NAV.map((g) => {
    const items = g.items.map((it) => {
      const cur = it.path === page.path;
      return `<li><a href="${relDir(here, pageDir(lang, it.path))}"${cur ? ' aria-current="page"' : ''}>${esc(it.label[lang])}</a></li>`;
    }).join('');
    return `<li class="docnav__group"><span class="docnav__title">${esc(g.group[lang])}</span><ul>${items}</ul></li>`;
  }).join('');
  return `<nav class="docnav" aria-label="${UI[lang].docsNav}"><details class="docnav__details" open><summary>${UI[lang].docsMenu}</summary><ul class="docnav__list">${groups}</ul></details></nav>`;
}

function docsPager(page: PageDef, lang: Lang, here: string): string {
  const flat = DOCS_NAV.flatMap((g) => g.items);
  const i = flat.findIndex((it) => it.path === page.path);
  if (i < 0) return '';
  const prev = flat[i - 1];
  const next = flat[i + 1];
  const lbl = lang === 'ru' ? { prev: 'Назад', next: 'Далее' } : { prev: 'Previous', next: 'Next' };
  const a = (it: (typeof flat)[number] | undefined, kind: 'prev' | 'next') =>
    it ? `<a class="pager__${kind}" href="${relDir(here, pageDir(lang, it.path))}"><span>${lbl[kind]}</span>${esc(it.label[lang])}</a>` : '<span></span>';
  return `<nav class="pager" aria-label="${lang === 'ru' ? 'Соседние разделы' : 'Adjacent sections'}">${a(prev, 'prev')}${a(next, 'next')}</nav>`;
}

export function renderPage({ page, lang, cfg, body, css, js }: RenderInput): string {
  const t = UI[lang];
  const here = pageDir(lang, page.path);
  const other: Lang = lang === 'ru' ? 'en' : 'ru';
  const otherHref = relDir(here, pageDir(other, page.path));
  const title = page.path === '' ? page.title[lang] : `${page.title[lang]} — BlockCode AI 2.0`;
  const nav = MAIN_NAV.map((n) => {
    const cur = n.section === page.section;
    return `<li><a href="${relDir(here, pageDir(lang, n.path))}"${cur ? ' aria-current="page"' : ''}>${esc(n.label[lang])}</a></li>`;
  }).join('');
  const footerCols = FOOTER.map((col) => `<div class="footer__col"><h2 class="footer__title">${t[col.title]}</h2><ul>${
    col.items.map((it) => `<li><a href="${relDir(here, pageDir(lang, it.path))}">${esc(it.label[lang])}</a></li>`).join('')
  }</ul></div>`).join('');
  const canonical = cfg.publicUrl ? `<link rel="canonical" href="${esc(cfg.publicUrl + here)}">` : '';
  const alternates = (['ru', 'en'] as const).map((l) =>
    `<link rel="alternate" hreflang="${l}" href="${relDir(here, pageDir(l, page.path))}">`).join('');
  const main = page.docs
    ? `<div class="docs container">${docsSidebar(page, lang, here)}<article class="docs__body prose">${body}${docsPager(page, lang, here)}</article></div>`
    : body;
  return `<!doctype html>
<html lang="${lang}" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description[lang])}">
<meta name="generator" content="BlockCode AI website ${cfg.version}">
${canonical}${alternates}
<link rel="icon" href="${relFile(here, 'favicon.svg')}" type="image/svg+xml">
<script>${THEME_INIT}</script>
${css.map((c) => `<link rel="stylesheet" href="${relFile(here, c)}">`).join('\n')}
<script type="module" src="${relFile(here, js)}"></script>
</head>
<body data-section="${page.section}">
<a class="skip" href="#main">${t.skip}</a>
<header class="header">
  <div class="header__inner container">
    <a class="brand" href="${relDir(here, pageDir(lang, ''))}">${markSvg()}<span class="brand__name">BlockCode AI</span><span class="brand__ver">2.0</span></a>
    <nav class="mainnav" id="mainnav" aria-label="${t.mainNav}"><ul>${nav}</ul></nav>
    <div class="header__tools">
      <a class="tool" href="${otherHref}" hreflang="${other}" lang="${other}" aria-label="${t.langLabel}" data-lang-switch>${icon('globe')}<span class="tool__text">${other.toUpperCase()}</span></a>
      <button class="tool" type="button" data-theme-toggle data-label-light="${t.themeToLight}" data-label-dark="${t.themeToDark}" aria-label="${t.theme}">${icon('sun', 'ico ico--sun')}${icon('moon', 'ico ico--moon')}</button>
      <a class="btn btn--primary btn--sm header__ide" href="${esc(cfg.appUrl)}">${t.openIde}</a>
      <button class="tool header__menu" type="button" aria-expanded="false" aria-controls="mainnav" data-menu-toggle>${icon('menu')}<span class="sr-only">${t.menu}</span></button>
    </div>
  </div>
</header>
<main id="main" tabindex="-1">
${main}
</main>
<footer class="footer">
  <div class="container">
    <div class="footer__top">
      <div class="footer__brand">
        <a class="brand" href="${relDir(here, pageDir(lang, ''))}">${markSvg()}<span class="brand__name">BlockCode AI</span><span class="brand__ver">2.0</span></a>
        <p class="footer__lab">${t.brandSub}</p>
        ${cfg.repoUrl ? `<p class="footer__repo">${ext(lang, cfg.repoUrl, t.repo)}</p>` : ''}
      </div>
      ${footerCols}
    </div>
    <p class="footer__note">${esc(t.footerNote.replace('{v}', cfg.version))}</p>
  </div>
</footer>
</body>
</html>
`;
}
