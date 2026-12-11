/** Реестр всех страниц сайта (порядок не важен; пути уникальны — проверяет генератор). */
import { GUIDE_DOCS } from './docs/guide.ts';
import { REFERENCE_DOCS } from './docs/reference.ts';
import { PROJECT_PAGES } from './pages/project.ts';
import { SITE_PAGES } from './pages/site.ts';
import type { PageDef } from './types.ts';

export const PAGES: PageDef[] = [...SITE_PAGES, ...PROJECT_PAGES, ...GUIDE_DOCS, ...REFERENCE_DOCS];
