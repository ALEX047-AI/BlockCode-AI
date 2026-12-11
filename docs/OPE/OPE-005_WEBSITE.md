# OPE-005 — публичный сайт, Developer Center, PWA (исполнитель «Сайт»)

Дата: 2026-12-11. Ветка `ope005/site` (от `446c049`). Все числа ниже — результаты фактических прогонов в
worktree этой ветки на Linux (Python 3.13, Node 22). Windows, реальные мобильные устройства и прогон CI на
GitHub не выполнялись.

## 1. Что сделано

### A. Публичный сайт (`website/`)

- Vite + TypeScript, без фреймворков. Vite собирает только `src/main.ts` (CSS, шрифты, клиентский JS);
  HTML-страницы формирует `scripts/generate.ts` из модулей `content/**` с **относительными** ссылками —
  одна сборка работает под `/`, `/site/` или любым префиксом. Русский — в корне, английский — в `en/`.
- Токены — из `frontend/src/ds/tokens.css` (единственный источник цвета). Шрифты IBM Plex Sans и
  JetBrains Mono — локально через `@fontsource` (подмножества latin и cyrillic).
- Переключатели языка и темы (светлая/тёмная, по умолчанию — системная), меню для узких экранов,
  ссылка «Перейти к содержимому», `prefers-reduced-motion`, работа без JS (содержимое и навигация доступны).
- Страницы (37 на каждом языке, всего 74): главная, о проекте, возможности, студии + 6 страниц студий,
  демо-тур (8 шагов на реальных снимках, кнопка «Открыть IDE»), архитектура (SVG-схема: сайт, IDE, API,
  AI Gateway, исполнение, хранилище; режимы LOCAL/CLOUD), загрузка (Windows-установщик и portable,
  Linux x64; ссылки настраиваются, по умолчанию — репозиторий; указано, что бинарники не подписаны) и
  системные требования, примеры, изменения (2.0.0-rc.1), команда, контакты, лицензии, конфиденциальность,
  условия, а также раздел документации (п. B).
- Паспорт: автор и ведущий разработчик — Александр Сухарев; команда — Александр Сухарев, Михаил Перчиков,
  Антон Можаровский; куратор — Мария Андреевна. Конкретные достижения участникам не приписаны, контакты
  участников не публикуются. Контакты сайта — только репозиторий и его Issues.
- Лицензии: указано, что лицензия продукта владельцем не выбрана; сторонние компоненты — ссылка на
  `THIRD_PARTY_NOTICES.md` в репозитории. Конфиденциальность и условия помечены как черновик, требующий
  юридической проверки владельцем (LOCAL — данные локально, телеметрии нет по ADR-006; CLOUD — данные на
  сервере развернувшей стороны; AI-запросы уходят выбранному пользователем провайдеру).
- Нет отзывов, рейтингов, логотипов клиентов, статистики пользователей, наград и сертификатов.
- Снимки экрана (26 webp + `index.json` в `website/public/screens/`) сняты `scripts/capture-screens.mjs`
  с production-сборки IDE: backend на порту 8831 с `BLOCKCODE_STATIC_DIR`, временным `BLOCKCODE_DATA_DIR`
  и демо-проектом `calc_engine`; обе темы, desktop и mobile. Сценарий выполняет реальные действия в UI
  (импорт блоков, запуск с переходом к ошибке, демо-агенты, шаблон App Builder, окно AI Connection
  Manager). Запуск `calc_engine` завершается `ZeroDivisionError` — это задуманная ошибка демо, на снимке
  она так и показана. Демо-проект помечен как демо.

### B. Developer Center (`/site/docs/`)

Разделы: быстрый старт, руководство пользователя, системные требования, 6 студий, подключение AI, формат
проекта, API, горячие клавиши, примеры, устранение неполадок, известные ограничения.

- Формат проекта описан по `backend/blockcode/storage/archive.py`; на странице указано, что
  `docs/API/PROJECT_FORMAT.md` на момент сборки отсутствует и описание выведено из кода.
- API — по `docs/API/CONTRACT.md`; горячие клавиши — из кода команд оболочки; примеры — из
  `storage/templates.py`; ограничения — по RELEASE_NOTES §5.
- В IDE добавлен пункт «Документация» (кнопка в TopBar `data-testid="topbar-docs"`, команда `shell.docs`):
  открывает `VITE_DOCS_URL` (по умолчанию `/site/docs/`, для en — `/site/en/docs/` или `VITE_DOCS_URL_EN`).

### C. Раздача сайта backend'ом и базовые пути

- `backend/blockcode/api/app.py`: `_mount_static` — список монтирований (префикс, корень, SPA-режим).
  `BLOCKCODE_SITE_DIR` включает сайт под `BLOCKCODE_SITE_BASE` (по умолчанию `/site/`), IDE — под
  `BLOCKCODE_APP_BASE` (по умолчанию `/`). Побеждает самый длинный префикс; каталог без `/` → 308;
  неизвестный путь сайта → 404-страница (SPA-fallback IDE не перехватывает); `api/*` не отдаётся статикой;
  `normalize_mount_base` отклоняет `/api/` и `..`. Совместимые маршруты `/api/health|analyze|execute`
  не затронуты.
- IDE: `VITE_BASE` задаёт `base` Vite и `basename` роутера (`frontend/src/basePath.ts`,
  `normalizeBase.ts`).
- `.env.example` (корень, `frontend/`, `website/`) — настраиваемые адреса, пример домена
  `blockcode-ai.example`.
- `packaging/build.py` включает `website/dist` как `site/`, если сайт собран; `packaging/launcher.py`
  передаёт `BLOCKCODE_SITE_DIR`; `--self-test` дополнительно проверяет `/site/docs/` и печатает
  `site: OK` либо `site: нет в сборке` (не ошибка). `scripts/run.sh|ps1 prod` подключают сайт, если он
  собран.
- `docs/API/CONTRACT.md` §0 — правило раздачи статики.

### D. PWA IDE

- `manifest.webmanifest`, иконки из знака продукта (192/512, maskable 192/512, apple-touch, `favicon.svg`;
  генератор `frontend/scripts/gen-pwa-icons.mjs` берёт цвета из `tokens.json`).
- Service worker (`src/pwa/sw.ts`, сборка плагином `pwaPlugin.ts`): precache только статических ресурсов
  сборки; хешированные ассеты — cache-first; навигация — network-first с офлайн-страницей; `/api/*` и
  запросы не GET никогда не кэшируются (фильтр `src/pwa/cachePolicy.ts`).
- Офлайн-страница ru/en (токены встроены). Уведомление об обновлении (toast с действием «Обновить»):
  новый SW активируется только по действию пользователя (`SKIP_WAITING`).
- Регистрация — только в production и в безопасном контексте (`VITE_PWA=0` отключает).

### E. Проверки и CI

- `website/scripts/check-links.mjs`, `check-tokens.mjs`, `e2e/site.mjs`; `frontend/e2e/pwa.mjs`,
  `frontend/e2e/base-path.mjs`.
- CI: задание `website` («Сайт»): `npm ci`, vitest, сборка, проверка ссылок, проверка литералов цвета.
  Задание пакета зависит от него и собирает сайт перед PyInstaller.

## 2. Результаты проверок

| Проверка | Команда | Результат |
|---|---|---|
| Backend lint | `.venv/bin/python -m ruff check backend` | OK |
| Backend типы | `mypy blockcode` и `--platform win32` | 66 файлов, без ошибок (оба) |
| Backend тесты | `pytest -p no:cacheprovider -o addopts= -q` | 505 passed, 2 skipped (база 489/2) |
| из них раздача статики | `pytest tests/test_static_site.py` | 16 passed |
| Frontend типы | `npx tsc -b` | OK |
| Frontend тесты | `npx vitest run` | 37 файлов, 401 тест passed (база 34/379) |
| Токены IDE | `npm run check:tokens` | OK, 288 файлов |
| Сборка IDE | `npx vite build` | OK |
| Сайт типы | `tsc -p tsconfig.json` (часть `npm run build`, website) | OK |
| Сайт тесты | `npx vitest run` (website) | 2 файла, 16 тестов passed |
| Сайт сборка | `npm run build` | 74 страницы (37 × 2 языка) |
| Ссылки | `npm run check:links` | 3346 внутренних ссылок OK, 15 внешних (не запрашивались); 2 предупреждения — ожидаемые файлы других исполнителей (п. 4) |
| Литералы цвета | `npm run check:tokens` (website) | нет литералов: 18 исходников + 1 собранный CSS |
| E2E сайта | `node e2e/site.mjs` | OK: 444 загрузки (74 страницы × 2 темы × 360/768/1440) без горизонтального переполнения и ошибок консоли; сценарии: тема, язык, меню, тур, skip-link, reduced motion, без JS, контраст ссылок и текста |
| E2E PWA | `node e2e/pwa.mjs` (frontend) | OK: манифест и иконки валидны; SW контролирует страницу в своей области; кэш 54 файла (46 в `assets/`), 0 записей `/api`; офлайн-страница ru и en; API офлайн ожидаемо недоступен |
| E2E базовый путь | `node e2e/base-path.mjs` (сборка `VITE_BASE=/app/ VITE_DOCS_URL=/docs/`) | OK: сайт на `/`, IDE на `/app/p/calc_engine/code`, область SW `/app/`, «Документация» открывает `/docs/` |
| Лаунчер (dev) | `python packaging/launcher.py --self-test` | `SELF-TEST OK`, `site: OK`; без `website/dist` — `site: нет в сборке` |
| Лаунчер (PyInstaller, Linux) | `packaging/build.py`, затем `dist/BlockCode-AI/BlockCode-AI --self-test` | `SELF-TEST OK`, `site: OK`; артефакты сборки удалены |

Снимки страниц сайта для отчёта (30 + `pwa-offline.png`) сохранены вне git:
`/mnt/project-files/blockcode-2.0/site-screens/`.

## 3. Что не проверялось

- Windows (лаунчер с сайтом, `run.ps1`), Inno Setup — не запускались; CI на GitHub не запускался.
- Реальные мобильные устройства и браузеры кроме Chromium (Playwright) — не проверялись.
- `e2e/site.mjs`, `pwa.mjs`, `base-path.mjs` в CI не включены (нужен браузер Playwright); выполнены локально.
- Поток обновления PWA (новый SW → toast → «Обновить») покрыт только vitest (`register.test.ts`), без
  браузерного сценария с двумя версиями сборки.
- Контраст проверен для пар токенов и ссылок, а не для каждого элемента каждой страницы.
- Внешние ссылки (15) не запрашивались по сети.
- Режим CLOUD описан как вариант развёртывания; в rc.1 отдельной серверной конфигурации нет, и на сайте это
  сказано.

## 4. Ограничения и зависимости

- `THIRD_PARTY_NOTICES.md` и `docs/API/PROJECT_FORMAT.md` пишут другие исполнители; `check-links`
  выдаёт по ним предупреждение, а не ошибку. После слияния предупреждения должны исчезнуть.
- Снимки показывают только русский интерфейс IDE (на английских страницах — те же снимки).
- При раскладке «сайт в корне домена» маршрут Swagger FastAPI `/docs` занимает путь без завершающего `/`;
  `/docs/` открывает сайт. При раскладке по умолчанию (`/site/`) конфликта нет.
- Без `VITE_DOCS_URL` в раскладке «IDE под `/app/`, сайт в корне» кнопка «Документация» ведёт на
  `/site/docs/` (404) — адрес нужно задать при сборке (описано в `.env.example`).
- `ruff check packaging` даёт I001 в `packaging/launcher.py` — было до изменений (проверено через
  `git stash`); CI проверяет только `backend`.

## 5. Предлагаемые строки RCM (вносит координатор)

| Описание | Статус | Доказательство |
|---|---|---|
| Публичный сайт ru/en, темы, 360–1920 px, только токены | VERIFIED | `e2e/site.mjs` 444 загрузки; `check:tokens` |
| Developer Center (быстрый старт … ограничения) по фактическому продукту | IMPLEMENTED_NOT_VERIFIED (содержание не проходило внешнюю вычитку) | `check:links` 3346 OK |
| Backend раздаёт сайт по `BLOCKCODE_SITE_DIR`, SPA IDE не сломан | VERIFIED | `test_static_site.py` 16 passed |
| Базовый путь IDE `VITE_BASE` | VERIFIED | `e2e/base-path.mjs` |
| PWA: манифест, иконки, SW без `/api`, офлайн ru/en, обновление по действию | PARTIAL (поток обновления — только vitest) | `e2e/pwa.mjs`; `cachePolicy.test.ts`, `register.test.ts` |
| Сайт в настольном пакете, self-test | PARTIAL (только Linux) | `--self-test`: `site: OK` |
| CI-задание «Сайт» | IMPLEMENTED_NOT_VERIFIED (прогон на GitHub не выполнялся) | `.github/workflows/ci.yml` |

## 6. Идеи для 2.1

- Включить браузерные e2e сайта и PWA в CI (кэшировать браузер Playwright).
- Снимки IDE с английским интерфейсом для `en/`.
- Поиск по документации (статический индекс при сборке).
- Браузерный сценарий обновления PWA на двух сборках.
- Перенести Swagger FastAPI на `/api/docs`, чтобы снять конфликт с `/docs/` сайта в корне домена.
