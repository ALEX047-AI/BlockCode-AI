# Block ⇄ Code Sync — BlockCode AI 2.0

Пакет `backend/blockcode/blocks`, маршруты `backend/blockcode/api/routes_blocks.py` (тег `Blocks`).
Словарь блоков и поддерживаемое подмножество Python — `docs/BLOCKS_VOCABULARY.md`.
Поведение интерфейса — `docs/DESIGN/handoff/INTERACTION_SPEC.md §3`.

## 1. Состав

| Модуль | Назначение |
|---|---|
| `vocabulary.py` / `vocabulary.json` | 60 типов блоков (26 стандартных Blockly + 34 `bc_*`), таблица поддерживаемых конструкций |
| `py2blocks.py` | `python_to_blocks(code, path, project_id?, graph?) → {workspace, source_map, unsupported, coverage}` |
| `blocks2py.py` | эталонный генератор `blocks_to_python(workspace) → {code, source_map, warnings, requires}` |
| `sync.py` | `detect_divergence(code, block_state, base_code?)`, `sync_marks`, вклад в UPG (`Block —MAPS_TO→ код`) |
| `store.py` | история BlockState (схема SQLite `blocks`, таблица `block_state_history`, ≤ 50 записей на файл) |
| `metrics.py` | метрики round-trip и точности карты строк (тесты, исследование) |

## 2. Два генератора — один текст

Python из блоков генерирует **frontend** (генератор Blockly, дебаунс 300 мс, по функциям). Backend держит
**эталонный** генератор с теми же правилами — для тестов, проверки расхождений (`generated_hash`) и исследования.
Оба обязаны давать побайтно одинаковый текст. Контроль — эталонные пары
`backend/tests/fixtures/blocks/*.json → *.py` (12 пар): backend проверяет их в `tests/test_blocks_generate.py`,
frontend — в vitest тем же набором файлов.

Правила генерации (полностью — docstring и код `blocks2py.py`):

* отступ 4 пробела; пустое тело или тело только из `bc_comment` → `pass`;
* верхние блоки — по `y + 0.2588·x`, без координат — в порядке массива; стеки верхнего уровня — один модуль;
* пустые строки: модуль — 2 вокруг def/class (`procedures_def*`, `bc_function`, `bc_class`, код-блок,
  начинающийся с `def`/`class`/`@`), 1 после docstring модуля и после группы импортов; тело класса — 1 вокруг
  методов; комментарии перед def/class «прилипают» к нему; в теле функции пустых строк нет;
* скобки — только по приоритетам Python (таблица `TUPLE < TERNARY < OR < AND < NOT < CMP < | < ^ < & < SHIFT <
  ADD < MUL < UNARY < POW < ATOM`); левоассоциативные операции: правый операнд того же приоритета в скобках;
  `**`: левый операнд с приоритетом ≤ `**` (в т. ч. `-2`) в скобках, правый — от UNARY; `bc_tuple.bare` без
  скобок только там, где допустим кортеж (присваивание, `return`, `for`, индекс, выражение-инструкция);
* строка — `"…"`, если в тексте нет `"` или есть оба вида кавычек, иначе `'…'`; экранирование: `\\`, кавычка,
  `\n`, `\r`, `\t`, непечатаемые (`str.isprintable() == False`: категории Unicode Cc, Cf, Cs, Co, Cn, Zl, Zp, Zs
  кроме пробела) — `\xNN` / `\uNNNN` / `\UNNNNNNNN`;
* `bc_docstring` и `bc_text_multiline` — `"""текст"""` (строки продолжения без отступа), если текст не содержит
  `"""`, `\`, `\r`, непечатаемых (кроме `\n`, `\t`) и не кончается на `"`; иначе — как обычная строка;
* f-строка: кавычка `'`, если код какого-либо выражения содержит `"`; `{`/`}` текста удваиваются; выражение,
  начинающееся с `{`, отделяется пробелом;
* `math_number`: целое значение → без `.0`; дробное → `repr`;
* комментарий: `# текст`, но `#текст` для текста, начинающегося с `!`, `:` или `#` (shebang); комментарий блока
  (`icons.comment`) — в конец первой строки инструкции через два пробела, многострочный — строками `#` перед ней;
* `bc_raw_python`: первая строка и строки, не входящие в `extraState.verbatim_lines`, получают текущий отступ;
  строки из `verbatim_lines` (внутри многострочных литералов) выводятся как есть;
* `math_single` ROOT/LN/LOG10/EXP, `bc_ai_prompt`, `bc_api_request` требуют модулей (`requires`): строки
  `import <m>` (по алфавиту) вставляются после docstring модуля или в начало, если в рабочем пространстве нет
  `bc_import` этого модуля.

Карта строк генератора: для блока-инструкции — `line..end_line` её текста (вложенные тела включены), для
блока-выражения — строка, на которой оно напечатано.

## 3. Импорт Python → блоки

* Разбор `ast.parse`; синтаксическая ошибка → весь файл одним `bc_raw_python` (`construct = syntax_error`).
* Каждая инструкция переводится в блок; если в ней есть неподдерживаемая конструкция — **вся инструкция**
  становится `bc_raw_python` с точным текстом (от начала строки/декоратора до конца строки с комментарием),
  отступ инструкции снимается, строки внутри многострочных литералов не трогаются (`verbatim_lines`).
  Изменения, сделанные при неудачной попытке (id, переменные, комментарии), откатываются по журналу — id
  остаются детерминированными. `unsupported[] = {line, end_line, construct, message}`.
* Комментарии (`tokenize`): на отдельной строке — `bc_comment` в том теле, где они стоят (хвостовые комментарии
  тела с отступом не меньше отступа тела — в конце тела); в конце строки простой инструкции или заголовка
  составной — комментарий блока; в другом месте внутри инструкции (`else:  # …`, внутри многострочного выражения) —
  инструкция становится код-блоком. **Текст не теряется ни в одном случае** (проверяется тестами BC-TC-026).
* `coverage = {supported_statements, total_statements, ratio}` — по узлам `ast.stmt` (ветка `elif` считается).
* `source_map[] = {block_id, line, end_line, upg_id?}` — для **всех** блоков (выражений тоже); строка инструкции с
  декораторами начинается с первого декоратора. `upg_id` — узел анализатора Function/Method/Class/Variable,
  объявленный на строке инструкции def/class/присваивания (берётся из актуального UPG проекта или из анализа
  файла с тем же `project_id`, поэтому совпадает с id графа проекта).
* Демо calc_engine: `calculator/evaluator.py` импортируется полностью (13/13 инструкций); `assign#left`
  (стр. 11) → блок `variables_set` **`b-11-8-0`** (в макетах — условный `#b-0217`), его Block-узел UPG связан
  `MAPS_TO` с `method:…::Evaluator.evaluate` (`match = enclosing`).

## 4. Модель согласования

`BlockState` (CONTRACT §1): `workspace`, `workspace_version` (оптимистическая блокировка, +1 на каждый PUT),
`code_version` = `file_version` файла в момент согласования, `generated_hash` = `file_version` текста,
который генератор даёт для сохранённого workspace, `source_map`, `last_source` (`code` после импорта, `blocks`
после генерации кода из блоков).

**Кто что записывает.**

* Импорт (`POST …/blocks/import`, действие «Импортировать в блоки»): backend строит workspace, ставит
  `code_version = версия файла`, `generated_hash = hash(blocks2py(workspace))`, `last_source = "code"`.
* Генерация из блоков (frontend): после записи файла с `source = "blocks"` frontend сохраняет BlockState с
  `code_version = версия записанного файла`, `generated_hash = hash(сгенерированного текста)`,
  `last_source = "blocks"` (хеш — `"sha256:" + первые 16 hex SHA-256 UTF-8 текста`).
* Правка блоков без генерации (генерация приостановлена расхождением) — PUT workspace со **старыми** отметками.

**`detect_divergence(code, block_state, base_code?)`** (`POST …/blocks/check`):

| код изменён (`file_version ≠ code_version`) | блоки изменены (`hash(gen) ≠ generated_hash`) | `ast(code) = ast(gen)` | состояние |
|---|---|---|---|
| любое | любое | да | `in_sync` (`details.formatting_only`, если отличается только оформление) |
| да | нет | нет | `code_edited`, а если в новом коде есть неподдерживаемое — `unsupported` (+ `details.unsupported`) |
| нет | да | нет | `blocks_edited` |
| да | да | нет | `conflict` |
| отметок нет | | нет | по `last_source`: `blocks` → `blocks_edited`, `code` → `code_edited`, иначе `conflict` |
| workspace нет | | | `code_edited` (`reason = no_workspace`) или `in_sync` для пустого файла |

`manual_edit_lines` — номера строк текущего кода, вставленных/изменённых относительно текста версии
`code_version` (маршрут берёт его из истории снимков файла, `details.base = "history"`), а если версии в истории
нет — относительно кода, сгенерированного из блоков (`base = "generated"`). Это строки с декорацией ✎ в Code
Studio. `details.generation_suspended = state ≠ in_sync` (INTERACTION_SPEC §3: пока расхождение не разрешено,
генерация для файла приостановлена); `details.actions` — варианты диалога расхождения:
`import_to_blocks` (POST import), `keep_code_block` (frontend оборачивает изменённые строки в `bc_raw_python` и
сохраняет BlockState с новыми отметками), `revert_code` (восстановление снимка версии `code_version`),
`ai_suggest_blocks` (changeset AI).

## 5. API

| Метод и путь | Тело / параметры | Ответ |
|---|---|---|
| POST `/blocks/from-python` | `{code, path?="main.py", project_id?}` | `{workspace, source_map, unsupported[], coverage}` |
| POST `/blocks/to-python` | `{workspace}` | `{code, source_map, warnings[{block_id, code, message}], requires[]}` |
| GET `/blocks/supported` | — | `{version, constructs[{construct, example, block, status: supported\|raw}], block_types, executable_block_types[], not_executable_block_types[]}` |
| GET `/blocks/vocabulary` | — | `{version, categories[], blocks[BlockSpec], supported_constructs[]}` |
| POST `/projects/{pid}/blocks/check` | `?path=` | `{path, workspace_version, state, details, manual_edit_lines[]}` |
| POST `/projects/{pid}/blocks/import` | `?path=&analyze=true`, тело `{workspace_version?}` | `{block_state, previous_workspace_version, unsupported[], coverage, upg: {block_nodes, maps_to_edges, dropped_edges}}` |
| GET `/projects/{pid}/blocks/history` | `?path=` | `[{id, workspace_version, reason, saved_at, code_version, last_source, workspace}]` |

Ошибки: 422 `invalid_path`, 422 `not_python` (не `.py`), 404 `file_not_found`/проект, 409 `workspace_conflict`
(`details.current_workspace_version`) — если передан устаревший `workspace_version` или состояние изменилось
параллельно. Импорт: предыдущее состояние (если был workspace) пишется в историю **после** успешного сохранения
нового; при `analyze=true` и отсутствующем/устаревшем UPG файла сначала выполняется анализ проекта
(`analyze_and_store`), чтобы MAPS_TO имели цели.

## 6. Вклад в UPG

`Origin.BLOCKS`: узел `Block` на каждый блок-инструкцию файла (`id = block:<pid>:<path>::<block_id>`,
`range` по карте строк, `parent` — Block-узел объемлющей инструкции, `attrs {block_id, block_type, raw}`,
`file_version` = версия кода) и ребро `MAPS_TO` к коду: к `upg_id` (`attrs.match = "exact"`), иначе к наименьшей
функции/методу/классу, содержащим строки блока, иначе к модулю (`match = "enclosing"`). Вклад сливается через
`storage.merge_graph_contribution`; Block-узлы других файлов сохраняются. Рёбра к отсутствующим узлам отбрасываются
слиянием (счётчик `dropped_edges`).

## 7. Результаты (контрольный набор, `tests/test_blocks_import.py`)

28 программ: 12 эталонных пар + 2 контрольные (`fixtures/blocks/control`: смешанный набор конструкций, комментарии и
код-блоки) + 14 файлов шаблонов проектов; 576 инструкций, 562 блока-инструкции, 620 строк кода.

| Метрика | Значение |
|---|---|
| Round-trip `ast.dump(blocks2py(py2blocks(code))) == ast.dump(code)` | 28 / 28 |
| Побайтно тот же текст | 23 / 28 (отличия — пустые строки, многострочные выражения в одну строку, `- 1` → `-1`) |
| Покрытие инструкций блоками (не код-блоки) | 533 / 576 = 92,5 % (шаблоны проектов: 303 / 310 = 97,7 %) |
| Точность карты строк по инструкциям (BC-TC-012) | 562 / 562 = 100 % |
| Точность карты по строкам кода | 620 / 620 = 100 % |
| Инструкции на той же строке после генерации | 78,3 % (сдвиг даёт только нормализация пустых строк/переносов) |
| Загрузка JSON в Blockly 13.5.1 (headless) и повторный `save` | 19 / 19 рабочих пространств, JSON совпадает |
| Скорость (14 000 строк, 2000 функций) | импорт ≈ 3,5 с (≈ 75 % — анализ UPG для `upg_id`); генерация ≈ 0,08 с |

## 8. Ограничения

* Не представлены блоками (становятся код-блоками): comprehension, lambda, множества, `*`/`**`-распаковка,
  `:=`, `with`, `async`, `yield`, `match`, `global`/`nonlocal`, `del`, `for/while … else`, `a = b = c`,
  `class … (metaclass=…)`, f-строки с выражением в спецификации формата, комментарии внутри многострочных
  выражений и на строках `else:`/`except:`.
* Сигнатура `bc_function`/`bc_method`, аннотации и декораторы — текстовые поля (исходный текст, если он
  однострочный, иначе `ast.unparse`); не редактируются блоками.
* Многострочные выражения генерируются одной строкой; пустые строки нормализуются; отступы табуляцией внутри
  код-блока при переотступе могут дать смешение табов и пробелов.
* `procedures_def*` — только функции верхнего уровня с позиционными параметрами и уникальным именем; вызов
  становится `procedures_call*` только при совпадении числа позиционных аргументов.
* `manual_edit_lines` — построчный diff; перенос строк без изменения отмечается как правка.
* Хеши `generated_hash` frontend и backend совпадают только при побайтно одинаковой генерации (эталонные пары).
