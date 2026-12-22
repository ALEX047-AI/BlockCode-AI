# Шрифты, иконки и графические ресурсы BlockCode AI

Перечень ресурсов, которые входят в веб-интерфейс (`frontend/`), с происхождением и лицензией.
Состояние на ветке `ope005/quality` (OPE-005). Пакеты npm и их лицензии — в
[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) и [DEPENDENCIES.csv](DEPENDENCIES.csv).

## 1. Шрифты

| Ресурс | Где используется | Происхождение | Лицензия | Правообладатель |
|---|---|---|---|---|
| IBM Plex Sans 400/500/600 (woff/woff2, наборы latin, latin-ext, cyrillic, cyrillic-ext, greek, vietnamese) | основной шрифт интерфейса, `src/main.tsx` | пакет `@fontsource/ibm-plex-sans` 5.3.1 | SIL OFL 1.1 | Copyright 2019 IBM Corp. |
| JetBrains Mono 400/500 (woff/woff2, наборы latin, latin-ext, cyrillic, greek, vietnamese) | моноширинный шрифт (код, идентификаторы), `src/main.tsx` | пакет `@fontsource/jetbrains-mono` 5.3.1 | SIL OFL 1.1 | Copyright 2020 The JetBrains Mono Project Authors |
| Codicon (`codicon.ttf`) | значки редактора Monaco | пакет `monaco-editor` 0.58.0 | в составе `monaco-editor` (MIT, Microsoft). Отдельного файла лицензии на шрифт в пакете нет; исходный проект `microsoft/vscode-codicons` указывает для значков CC BY 4.0 — перед релизом владельцу стоит подтвердить по исходному репозиторию | Microsoft Corporation |

Шрифты подключаются из пакетов npm при сборке (Vite копирует файлы в `dist/assets/`), не изменяются и
отдельно не распространяются; текст OFL 1.1 — в THIRD_PARTY_NOTICES.md (разделы пакетов `@fontsource/*`).

## 2. Иконки

| Ресурс | Где | Происхождение | Лицензия |
|---|---|---|---|
| Иконки интерфейса (79 файлов `src/**/*.{ts,tsx}` импортируют `lucide-react`) | вся оболочка и студии | пакет `lucide-react` 1.89.0 | ISC (часть иконок происходит из Feather — MIT; оба текста в пакете) |
| Значки редактора Monaco | Code Studio, Diff | `monaco-editor` | см. «Codicon» выше |
| Знак продукта (четыре квадрата: два залитых цветами `--acc` и `--ai`, два контурных) | вкладка браузера (`favicon.svg`), значки PWA | собственный знак из финального дизайна BlockCode (`docs/DESIGN/artboards/Hub-Main.dc.html`, логотип в шапке Project Hub). Файлы значков готовит исполнитель «Сайт и PWA» (OPE-005) | собственный ресурс владельца проекта; лицензия проекта не назначена |
| Значок в шапке IDE (`Blocks` из lucide) | `src/shell/TopBar.tsx`, `src/tablet/TabletShell.tsx` | `lucide-react` | ISC |

## 3. Изображения и прочие ресурсы

| Ресурс | Где | Происхождение | Лицензия |
|---|---|---|---|
| `public/blockly-media/*` (12 файлов: `sprites.svg`, `delete-icon.svg`, `dropdown-arrow.svg`, `foldout-icon.svg`, `resize-handle.svg`, `quote0.png`, `quote1.png`, `pilcrow.png`, `1x1.gif`, `handopen.cur`, `handclosed.cur`, `handdelete.cur`) | Block Studio (`media: '/blockly-media/'`) | побайтовая копия каталога `media` пакета `blockly` 13.5.1 (проверено `cmp`, все 12 совпадают) | Apache-2.0; правообладатель по заголовкам исходных файлов Blockly — Google LLC (в файле LICENSE пакета строки Copyright нет) |
| Звуки Blockly (`click.mp3`, `delete.mp3` и др.) | не копируются в `public/`, в сборку не входят | — | — |
| `public/ts/*.wasm` (11 файлов: `tree-sitter.wasm` и грамматики python, javascript, typescript, tsx, cpp, c, java, c_sharp, go, rust) | ядро перегонки код ⇄ блоки (`src/ub`) | копируются при сборке из пакетов `web-tree-sitter` 0.25.10 и `tree-sitter-wasms` 0.1.13 (`scripts/copy-ts-wasm.mjs`), в git не хранятся | MIT (web-tree-sitter); Unlicense (сборка tree-sitter-wasms), грамматики — MIT |
| Встроенные SVG-схемы (`src/graph/Legend.tsx`, `src/studios/blocks/Minimap.tsx`, `src/mobile/screens/MapScreen.tsx`, `src/mobile/screens/Workflows.tsx`, `src/graph/export.ts`) | легенда графа, мини-карты, экспорт SVG | рисуются кодом проекта по данным графа | код проекта |
| `src/ds/tokens.json`, `src/ds/tokens.css` | цвета, размеры, типографика | токены из финального дизайна (`docs/DESIGN/handoff/tokens.json`) | материалы проекта |
| `src/studios/blocks/vocabulary.json` | словарь блоков | создаётся `backend/blockcode/blocks/vocabulary.py` | код проекта |

Стандартные шаблонные ресурсы (`vite.svg`, `react.svg` и т. п.) в репозитории отсутствуют
(проверка: `find frontend -name 'vite.svg' -o -name 'react.svg'` вне `node_modules` — пусто).

## 4. Материалы дизайна

`docs/DESIGN/` — финальный дизайн (handoff, 78 артбордов), предоставленный владельцем. В сборки продукта
не входит; используется как спецификация.
