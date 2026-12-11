# OPE-005 — соответствие дизайну и адаптивность

Исполнитель: «Соответствие дизайну и адаптивность». Ветка `ope005/design` (worktree `/home/user/wt-design`),
база `8ae68a2`. Дата: 2026-12-11. Подробный отчёт — [docs/QA/DESIGN_COMPLIANCE.md](../QA/DESIGN_COMPLIANCE.md),
матрица — [docs/QA/design_compliance.csv](../QA/design_compliance.csv), снимки —
[docs/FINAL_EVIDENCE/SCREENSHOT_INDEX.md](../FINAL_EVIDENCE/SCREENSHOT_INDEX.md). Это внутренняя проверка,
не внешний аудит.

## 1. Итоги

| Проверка | Результат |
|---|---|
| Артборды в матрице | 78 из 78: 39 соответствуют, 10 соответствуют с отличиями, 6 справочных, 23 Discovery (не production) |
| Снимки продукта в состояниях артбордов | 79, не воспроизведено 0, переполнения 0, ошибок консоли 0 |
| Токены tokens.json ↔ CSS | 115/115 |
| Горячие клавиши INTERACTION_SPEC | 17/17 (до исправления Alt F7 из редактора не работал) |
| Адаптивность: 11 размеров × 15 экранов | 165 ячеек без проблем (до: 11 с перекрытиями, 80 с целями касания < 40 px) |
| Ориентация / клавиатура / масштаб 200 % | 4/4 / 6/6 / 3 экрана без переполнения |

## 2. Что сделано (файлы)

- `frontend/e2e/design-compliance.mjs` — снимки 78 артбордов и 79 состояний продукта, токены, клавиши.
- `frontend/e2e/responsive-matrix.mjs` — матрица адаптивности, ориентация, клавиатура, масштаб, meta viewport.
- `frontend/src/studios/code/EditorPane.tsx` — курсор пользователя выделяет сущность UPG (Alt F7 / Alt B / Alt T
  из редактора); межстрочный интервал кода 1.68 (`type.code`).
- `frontend/src/editor/monaco.ts` (`CODE_LINE_HEIGHT`), `frontend/src/studios/blocks/PythonPane.tsx`.
- `backend/blockcode/storage/settings.py` — `editor.font_size` по умолчанию 13 (как во frontend `DEFAULT_EDITOR`);
  `backend/tests/test_storage_settings.py`. Контракт API не меняется (поле и диапазон те же).
- `frontend/src/responsive/touchMode.ts` (+ тест), `frontend/src/responsive/touch.css`, `frontend/src/main.tsx`,
  `frontend/src/mobile/MobileShell.tsx` — сенсорный режим `html[data-touch]` по размеру окна для всех страниц,
  цели касания ≥ 40 px.
- `frontend/src/responsive/breakpoints.ts` (+ тест) — телефон в альбоме (< 1024 × < 500) → Mobile Workspace;
  `isKeyboardResize`: виртуальная клавиатура не перестраивает раскладку; `frontend/src/tablet/TabletShell.tsx`
  — ориентация планшета не меняется от клавиатуры.
- `frontend/src/ai/ai.css` — AICM ≤ 860 px: секции в одну колонку не сжимаются (форма наезжала на проверку).
- `frontend/src/ai/assistant/chatStore.ts`, `AssistantPanel.tsx` (+ тест) — черновик сообщения AI в сторе проекта.
- Документы: `docs/QA/DESIGN_COMPLIANCE.md`, `docs/QA/design_compliance.csv`, `docs/FINAL_EVIDENCE/SCREENSHOT_INDEX.md`,
  `docs/FINAL_EVIDENCE/screenshots/` (28 webp, 1.2 МБ). Полный набор снимков (406 файлов, ≈ 15 МБ) —
  `/mnt/project-files/blockcode-2.0/design-screens/`, не в git.

## 3. Команды и фактические результаты

```bash
cd frontend && npx vite build
# backend: временный каталог данных, тестовый провайдер, статика из dist; облачный — BLOCKCODE_MODE=cloud
BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/dist \
  ../.venv/bin/python -m uvicorn blockcode.api.app:app --port 8860 &      # и 8862 (чистый), 8863 (cloud)
(cd ../docs/DESIGN/artboards && python3 -I -m http.server 8861 --bind 127.0.0.1) &
BC_URL=http://127.0.0.1:8860 BC_CLEAN_URL=http://127.0.0.1:8862 ART_URL=http://127.0.0.1:8861 node e2e/design-compliance.mjs
BC_URL=http://127.0.0.1:8860 BC_CLOUD_URL=http://127.0.0.1:8863 node e2e/responsive-matrix.mjs
```

| Проверка | Результат |
|---|---|
| `npx tsc -b` | без ошибок |
| `npx vitest run` | 41 файл, 495 passed |
| `npm run lint` | 0 ошибок, 6 предупреждений (react-hooks, не в изменённых строках) |
| `npm run check:tokens` | ок, 304 файла |
| `npx vite build` | успешно |
| `.venv/bin/python -m ruff check backend` | All checks passed |
| `mypy blockcode` / `--platform win32` | Success, 80 файлов (оба) |
| `pytest -p no:cacheprovider -o addopts= -q` | 965 passed, 3 skipped |
| e2e `design-compliance.mjs` | код 0 (79 снимков, токены 115/115, клавиши 17/17) |
| e2e `responsive-matrix.mjs` | код 0 (165 ячеек, ориентация 4/4, клавиатура 6/6) |
| e2e `mobile-tablet.mjs` | код 0, 38 проверок |
| e2e `visual-qa.mjs` | код 0, 94 проверки, «нарушений нет» |
| e2e `ai.mjs` / `studios-code-blocks.mjs` / `foundation-smoke.mjs` | код 0: 12 / 10 / 5 шагов |

## 4. Что не проверено

- Реальные устройства iOS/Android, жесты, настоящие экранные клавиатуры (имитация — уменьшение высоты окна),
  экранные дикторы, отдельный аудит aria.
- Вручную просмотрены 9 пар «артборд | продукт» из 79; остальные проверены метриками.
- AI-состояния — только тестовый провайдер-эхо; реальная модель не вызывалась.
- Ошибка консоли `<rect> width` (отрицательная) в оболочке планшета при 844×390 на настройках проекта исчезла
  вместе с переходом этого размера на мобильную оболочку; её причина отдельно не исследовалась.

## 5. Остающиеся отличия (не исправлялись)

Hub-Main (нет мини-графа в инспекторе, «Избранные», «Архив»), Block-Main (блоки Blockly крупнее), Arch-Main
(мелкий «Вписать», фильтры поверх холста), Agent-Main (демо-граф в один ряд, мелкий масштаб), AICM-Proto
(нет демо-переключателя прототипа), Tab-Land (нет вкладки Hub, «Запуск»), Mob-3/Mob-7 (лист «Подключения»),
Code-Main («Терминал» — консоль приложения). Подробно — DESIGN_COMPLIANCE.md §4.

Решение D-1 (телефон в альбоме → Mobile Workspace) расходится с буквой RESPONSIVE_SPEC (оболочка только по
ширине) — предлагается внести в RESPONSIVE_SPEC / DESIGN_DECISIONS.

## 6. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| OPE5-D-01 | Матрица соответствия всем 78 артбордам (Discovery помечены как не production) | VERIFIED | docs/QA/design_compliance.csv, DESIGN_COMPLIANCE.md §2; design-compliance.mjs код 0 |
| OPE5-D-02 | Токены продукта совпадают с tokens.json | VERIFIED | design-compliance.mjs `tokens`: 115/115 |
| OPE5-D-03 | Горячие клавиши INTERACTION_SPEC §1–2 (в т. ч. reveal из редактора) | VERIFIED | design-compliance.mjs `keys`: 17/17 |
| OPE5-D-04 | Адаптивность 360–1920, портрет/альбом: нет переполнения, недоступных и перекрытых элементов | VERIFIED | responsive-matrix.mjs: 165 ячеек без проблем |
| OPE5-D-05 | Цели касания ≥ 40 px на сенсорных размерах, включая вход и онбординг | VERIFIED | responsive-matrix.mjs: 0 ячеек < 40 px; touchMode.test.ts |
| OPE5-D-06 | Смена ширины/ориентации и виртуальная клавиатура без потери состояния и фокуса | VERIFIED | responsive-matrix.mjs: 4/4, 6/6; assistant.test.tsx, breakpoints.test.ts |
| OPE5-D-07 | Масштаб 200 % и разрешённое масштабирование страницы | VERIFIED | responsive-matrix.mjs `zoom`, meta viewport |
| OPE5-D-08 | Проверка на реальных мобильных устройствах | NOT_VERIFIED | не выполнялась |
| RQ-032-03 | Нет горизонтального переполнения | VERIFIED | + responsive-matrix.mjs (165 ячеек), design-compliance.mjs (79 снимков) |

## 7. Идеи для 2.1

- Раскладка демо-workflow в несколько рядов и минимальный масштаб «Вписать» для графов агентов.
- Мини-граф проекта и «Избранные/Архив» в Hub по артборду.
- Компактный рендерер Blockly (размер блоков как на артборде).
- Проверка на реальных устройствах (BrowserStack или парк устройств) и аудит aria экранным диктором.
