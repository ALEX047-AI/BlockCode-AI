# Словарь блоков BlockCode AI 2.0 (`bc-blocks/1`)

Единый словарь Block Studio для backend и frontend. Источник истины — `backend/blockcode/blocks/vocabulary.py`,
машиночитаемая копия — `backend/blockcode/blocks/vocabulary.json` (тест сверяет их; перегенерация:
`python -m blockcode.blocks.vocabulary`), по сети — `GET /api/v2/blocks/vocabulary`.
Поддерживаемое подмножество Python (ADR-003, открытое решение №3 в DESIGN_DECISIONS) — `GET /api/v2/blocks/supported`
и таблица в конце документа. Синхронизация блоков и кода — `docs/OPE/BLOCK_CODE_SYNC.md`.

**60 типов**: 26 стандартных блоков Blockly и 34 собственных с префиксом `bc_` по 15 категориям.

## 1. Формат сериализации

Рабочее пространство — JSON `Blockly.serialization.workspaces.save(workspace)` (Blockly 13):

```json
{"blocks": {"languageVersion": 0, "blocks": [
   {"type": "variables_set", "id": "b-11-8-0", "x": 20, "y": 0,
    "fields": {"VAR": {"id": "v-left"}},
    "inputs": {"VALUE": {"block": {"type": "bc_call", "id": "b-11-15-1",
       "extraState": {"mode": "method", "args": 1, "keywords": []},
       "fields": {"NAME": "evaluate"},
       "inputs": {"OBJ": {"block": {"type": "variables_get", "id": "b-11-15-0", "fields": {"VAR": {"id": "v-self"}}}},
                  "ARG0": {"block": {"type": "bc_attribute", "id": "b-11-29-1", "fields": {"ATTR": "left"},
                     "inputs": {"OBJ": {"block": {"type": "variables_get", "id": "b-11-29-0", "fields": {"VAR": {"id": "v-node"}}}}}}}}}}},
    "icons": {"comment": {"text": "комментарий в конце строки", "pinned": false, "height": 80, "width": 160}},
    "next": {"block": {"...": "следующая инструкция"}}}]},
 "variables": [{"name": "left", "id": "v-left"}]}
```

* `fields` — значения полей; поле переменной — `{"id": <id переменной>}`, список переменных — в `variables`.
* `inputs.<ИМЯ>.block` — блок во входе (value- или statement-вход); цепочка инструкций — через `next`.
* `extraState` — состояние мутаций (для `controls_if`, `lists_create_with`, `procedures_*` — формат Blockly,
  для `bc_*` — описан в таблице).
* Блоки с формой `top` (`procedures_def*`) всегда верхнего уровня; остальные инструкции верхнего уровня одного
  модуля образуют стеки. Верхние блоки упорядочиваются по `y + 0.2588·x` (как `getTopBlocks(true)`).
* Импорт задаёт `x = 20`, `y = (строка − 1)·24`; frontend после загрузки вызывает `workspace.cleanUp()`.
* id блоков, созданных импортом: `b-<строка>-<колонка>-<n>` (позиция узла AST, `n` — номер среди блоков с той же
  позицией); id переменной — `v-<имя>`. Блоки, созданные в редакторе, сохраняют id Blockly.

Все 19 рабочих пространств эталонного набора (`backend/tests/fixtures/blocks`, шаблоны проектов) проверены в
headless Blockly 13.5.1: загрузка → `save` даёт тот же JSON (с точностью до порядка ключей).

## 2. Обязательные настройки frontend

1. **Динамическая типизация.** Стандартные блоки Blockly имеют проверки типов (`math_arithmetic` ждёт `Number`,
   `text` выдаёт `String`), а в Python `"a" + str(b)` — обычное дело. Рабочее пространство создаётся с
   проверяющим, который не проверяет типы:
   ```ts
   class DynamicChecker extends Blockly.ConnectionChecker { doTypeChecks() { return true; } }
   Blockly.registry.register(Blockly.registry.Type.CONNECTION_CHECKER, 'bc_dynamic', DynamicChecker, true);
   Blockly.inject(el, { plugins: { connectionChecker: 'bc_dynamic' }, ... });
   ```
   Без этого загрузка импортированного кода падает с «Connection checks failed».
2. **Генератор Python** — собственный (`pythonGenerator` переопределяется для всех 60 типов) по правилам
   `backend/blockcode/blocks/blocks2py.py`; эталонные пары — §5.
3. **`controls_for`** в BlockCode имеет семантику `range` Python: `TO` не включается
   (`for i in range(FROM, TO[, BY])`), подпись блока: «для i от A до B (не включая) шаг C». Вход `BY` пустой →
   `range(FROM, TO)`. `for i in range(n)` импортируется как `controls_forEach` + `bc_call range`.
4. **`math_change`** генерирует `x += d` (а не стандартное `x = (x if isinstance(...) else 0) + d`).
5. **Имена переменных в Blockly нечувствительны к регистру**: если в файле есть `value` и `VALUE`, переменной
   Blockly становится первое имя, второе представляется блоком `bc_name` (код не меняется).
6. **Числа**: `math_number` — только для целых `|x| < 2^53` и дробных без экспоненты (`2.5`), записанных так же,
   как `repr`. Остальное (`0.0`, `1e9`, `0xFF`, `1_000`, комплексные, bytes) — `bc_literal` с исходным текстом:
   JSON/JS теряет различие `0.0`/`0`.
7. `bc_raw_python` — read-only (пунктир `--warn`, INTERACTION_SPEC §3); правка — только в Code Studio.

## 3. Типы блоков

Обозначения: **жирный** тип — собственный блок; вид `value` — выражение, `statement` — инструкция, `top` — только
верхний уровень; `stmt` — statement-вход; `?` — необязательный вход; `…` — нумерованная серия (`ARG0`, `ARG1`, …);
«исп.» — исполняет ли результат ограниченный интерпретатор `core/interpreter.py` (причина — поле
`executable_reason` в JSON).

### Variables

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| variables_get | value | `VAR` (variable) | — | — | `{VAR}` | да | Name (переменная, связанная в файле) |
| variables_set | statement | `VAR` (variable) | `VALUE` | — | `{VAR} = {VALUE}` | да | Assign (одна цель-имя) |
| **bc_name** | value | `NAME` (input) | — | — | `{NAME}` | да | Name (не связанное присваиванием в файле) |
| **bc_assign** | statement | — | `TARGET`, `VALUE` | — | `{TARGET} = {VALUE}` | да | Assign (цель — атрибут, индекс, кортеж/список имён) |
| **bc_augassign** | statement | `OP` (dropdown) | `TARGET`, `VALUE` | — | `{TARGET} {OP}= {VALUE}` | да | AugAssign (кроме «имя += …») |
| **bc_annassign** | statement | `ANNOTATION` (input) | `TARGET`, `VALUE`? | — | `{TARGET}: {ANNOTATION} = {VALUE}` | да | AnnAssign |

### Logic

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| logic_boolean | value | `BOOL` (dropdown) | — | — | `True \| False` | да | Constant(True/False) |
| logic_null | value | — | — | — | `None` | да | Constant(None) |
| logic_negate | value | — | `BOOL` | — | `not {BOOL}` | да | UnaryOp(Not) |
| logic_operation | value | `OP` (dropdown) | `A`, `B` | — | `{A} and\|or {B}` | да | BoolOp (n значений → левая цепочка) |
| logic_compare | value | `OP` (dropdown) | `A`, `B` | — | `{A} == != < <= > >= {B}` | да | Compare (одна операция ==, !=, <, <=, >, >=) |
| **bc_compare** | value | `OP` (dropdown) | `A`, `B` | — | `{A} in\|not in\|is\|is not {B}` | да | Compare (одна операция in, not in, is, is not) |
| **bc_compare_chain** | value | — | `A0`, `A1`, `A…` | `ops` | `{A0} op0 {A1} op1 {A2} …` | да | Compare (цепочка: a < b < c) |

### Mathematics

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| math_number | value | `NUM` (number) | — | — | `{NUM}` | да | Constant(int \|x\| < 2^53, float без экспоненты) |
| **bc_literal** | value | `CODE` (input) | — | — | `{CODE}` | да | Constant (число в особой записи, bytes, complex, ...) |
| math_arithmetic | value | `OP` (dropdown) | `A`, `B` | — | `{A} + - * / ** {B}` | да | BinOp(+, -, *, /, **) |
| math_modulo | value | — | `DIVIDEND`, `DIVISOR` | — | `{DIVIDEND} % {DIVISOR}` | да | BinOp(%) |
| **bc_binop** | value | `OP` (dropdown) | `A`, `B` | — | `{A} // << >> \| ^ & @ {B}` | да | BinOp(//, <<, >>, \|, ^, &, @) |
| math_single | value | `OP` (dropdown) | `NUM` | — | `-{NUM} \| abs({NUM}) \| math.sqrt/log/log10/exp({NUM}) \| 10 ** {NUM}` | да | UnaryOp(USub) → OP=NEG |
| math_change | statement | `VAR` (variable) | `DELTA` | — | `{VAR} += {DELTA}` | да | AugAssign(имя += …) |

### Text

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| text | value | `TEXT` (input) | — | — | `"{TEXT}"` | да | Constant(str) |
| **bc_text_multiline** | value | `TEXT` (multilinetext) | — | — | `"""{TEXT}"""` | да | Constant(str), записанная в тройных кавычках на нескольких строках |
| text_join | value | — | `ADD0`, `ADD…` | `itemCount` | `str({ADD0}) + str({ADD1}) + …` | да | — (только из блоков) |
| **bc_fstring** | value | — | `EXPR…` | `parts` | `f"…{EXPRi!conv:spec}…"` | да | JoinedStr; FormattedValue |
| **bc_docstring** | statement | `TEXT` (multilinetext) | — | — | `"""{TEXT}"""` | да | Expr(Constant(str)) первой инструкцией модуля/функции/класса |
| **bc_comment** | statement | `TEXT` (input) | — | — | `# {TEXT}` | да | комментарий на отдельной строке (tokenize) |

### Lists

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| lists_create_with | value | — | `ADD0`, `ADD…` | `itemCount` | `[{ADD0}, {ADD1}, …]` | да | List |
| **bc_subscript** | value | — | `OBJ`, `INDEX` | — | `{OBJ}[{INDEX}]` | да | Subscript |
| **bc_slice** | value | — | `LOWER`?, `UPPER`?, `STEP`? | `step` | `{LOWER}:{UPPER}:{STEP}` | да | Slice |

### Collections

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_dict** | value | — | `KEY0`, `VALUE0`, `KEY…` | `itemCount` | `{{KEY0}: {VALUE0}, …}` | да | Dict (без **распаковки) |
| **bc_tuple** | value | — | `ADD0`, `ADD…` | `itemCount`, `bare` | `({ADD0}, {ADD1}, …)` | да | Tuple |

### Loops

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| controls_whileUntil | statement | `MODE` (dropdown) | `BOOL`, `DO` stmt | — | `while {BOOL}: \| while not {BOOL}:` | да | While (без else) |
| controls_for | statement | `VAR` (variable) | `FROM`, `TO`, `BY`?, `DO` stmt | — | `for {VAR} in range({FROM}, {TO}[, {BY}]):` | да | For(имя in range(a, b[, c])) без else |
| controls_forEach | statement | `VAR` (variable) | `LIST`, `DO` stmt | — | `for {VAR} in {LIST}:` | да | For(имя in …) без else |
| **bc_for** | statement | — | `TARGET`, `ITER`, `DO` stmt | — | `for {TARGET} in {ITER}:` | да | For(кортеж/атрибут in …) без else |
| controls_flow_statements | statement | `FLOW` (dropdown) | — | — | `break \| continue` | да | Break; Continue |

### Conditions

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| controls_if | statement | — | `IF0`, `DO0` stmt, `IF…`, `DO…` stmt, `ELSE` stmt | `elseIfCount`, `hasElse` | `if {IF0}: … elif {IFn}: … else: …` | да | If / elif / else |
| logic_ternary | value | — | `IF`, `THEN`, `ELSE` | — | `{THEN} if {IF} else {ELSE}` | да | IfExp |

### Functions

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| procedures_defnoreturn | top | `NAME` (input) | `STACK` stmt | `params` | `def {NAME}(p1, p2):↵     {STACK}` | да | FunctionDef верхнего уровня: только позиционные параметры, без декораторов/аннотаций, без return значения |
| procedures_defreturn | top | `NAME` (input) | `STACK` stmt, `RETURN`? | `params` | `def {NAME}(p1, p2):↵     {STACK}↵     return {RETURN}` | да | FunctionDef верхнего уровня с return значения (return остаются в STACK как bc_return) |
| procedures_callnoreturn | statement | — | `ARG…` | `name`, `params` | `{name}({ARG0}, …)` | да | Expr(Call) процедуры этого файла |
| procedures_callreturn | value | — | `ARG…` | `name`, `params` | `{name}({ARG0}, …)` | да | Call процедуры этого файла (совпадает число позиционных аргументов) |
| **bc_function** | statement | `NAME` (input), `PARAMS` (input), `RETURNS` (input), `DECORATORS` (multilinetext) | `STACK` stmt | — | `@{DECORATORS}↵ def {NAME}({PARAMS}) -> {RETURNS}:↵     {STACK}` | да | FunctionDef (вложенная, со значениями по умолчанию, *args, аннотациями, декораторами) |
| **bc_return** | statement | — | `VALUE`? | — | `return {VALUE}` | да | Return |
| **bc_call** | value | `NAME` (input) | `OBJ`?, `FUNC`?, `ARG…`, `KW…` | `mode`, `args`, `keywords` | `{NAME}(…) \| {OBJ}.{NAME}(…) \| {FUNC}(…)` | да | Call (без *args/**kwargs) |
| **bc_expr_statement** | statement | — | `VALUE` | — | `{VALUE}` | да | Expr |
| **bc_pass** | statement | — | — | — | `pass` | да | Pass |

### Input/Output

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| text_print | statement | — | `TEXT` | — | `print({TEXT})` | да | Expr(Call print с одним аргументом) |
| **bc_input** | value | — | `PROMPT`? | — | `input({PROMPT})` | да | Call input(…) с ≤ 1 аргументом |

### Exceptions

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_try_except** | statement | `NAME…` (input) | `BODY` stmt, `TYPE…`?, `HANDLER…` stmt, `ELSE` stmt, `FINALLY` stmt | `handlers`, `hasElse`, `hasFinally` | `try: {BODY} except {TYPEi} as {NAMEi}: {HANDLERi} else: {ELSE} finally: {FINALLY}` | да | Try |
| **bc_raise** | statement | — | `EXC`?, `CAUSE`? | — | `raise {EXC} from {CAUSE}` | да | Raise |
| **bc_assert** | statement | — | `TEST`, `MSG`? | — | `assert {TEST}, {MSG}` | да | Assert |

### Classes

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_class** | statement | `NAME` (input), `DECORATORS` (multilinetext) | `BASE…`, `BODY` stmt | `bases` | `@{DECORATORS}↵ class {NAME}({BASE0}, …):↵     {BODY}` | да | ClassDef (без keywords/metaclass) |
| **bc_method** | statement | `NAME` (input), `PARAMS` (input), `RETURNS` (input), `DECORATORS` (multilinetext) | `STACK` stmt | — | `@{DECORATORS}↵ def {NAME}({PARAMS}) -> {RETURNS}:↵     {STACK}` | да | FunctionDef в теле класса |
| **bc_attribute** | value | `ATTR` (input) | `OBJ` | — | `{OBJ}.{ATTR}` | да | Attribute |

### Modules

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_import** | statement | `NAMES` (input) | — | — | `import {NAMES}` | да | Import |
| **bc_from_import** | statement | `MODULE` (input), `NAMES` (input) | — | — | `from {MODULE} import {NAMES}` | да | ImportFrom |
| **bc_raw_python** | statement | `CODE` (multilinetext) | — | `construct`, `message`, `verbatim_lines` | `{CODE}` | да | любая неподдерживаемая инструкция |

### AI

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_ai_prompt** | value | `MODEL` (input), `BASE_URL` (input) | `PROMPT` | — | `httpx.post({BASE_URL} + "/chat/completions", json={"model": {MODEL}, "messages": [{"role":` | **нет** | — (только из блоков) |

### API

| type | вид | поля | входы | extraState | Python | исп. | импорт из AST |
|---|---|---|---|---|---|---|---|
| **bc_api_request** | value | `METHOD` (dropdown) | `URL`, `BODY`? | — | `httpx.request({METHOD}, {URL}, json={BODY}, timeout=30).json()` | **нет** | — (только из блоков) |

### Исполнимость

* Всё, что импортируется из Python, кроме `bc_raw_python`, порождает код из подмножества интерпретатора; ограничения
  самого интерпретатора сохраняются: декораторы (`DECORATORS` у `bc_function`/`bc_method`/`bc_class`) и
  импорты вне `math`, `random`, `statistics`, `string` и модулей проекта отклоняются Preflight-проверкой
  (`RunResult.status = "unsupported"`).
* `bc_raw_python` исполняется, если его текст входит в подмножество (list comprehension, lambda — да;
  `with`, `async`, `match`, `yield` — нет).
* **`bc_ai_prompt`** (категория AI) генерирует OpenAI-совместимый вызов
  `httpx.post(BASE_URL + "/chat/completions", …)` с ключом из `BLOCKCODE_AI_KEY` и добавляет `import httpx`,
  `import os`; **`bc_api_request`** (категория API) — `httpx.request(METHOD, URL, json=BODY, timeout=30).json()`.
  Оба **не исполняются** интерпретатором: песочница работает без сети и не даёт модуль `httpx` (проверено тестом:
  статус `unsupported`). Код предназначен для экспорта проекта; в продукте для LLM/HTTP используются узлы
  LLM и API Request в Agent Studio (с политикой разрешений). В блоки из Python они не импортируются — такой код
  становится обычными `bc_call`.

## 4. Поддерживаемые конструкции Python (импорт в блоки)

Неподдерживаемая инструкция целиком становится `bc_raw_python` с точным исходным текстом (включая
комментарии и строки многострочных литералов — их номера в `extraState.verbatim_lines`, они не переотступаются).
Если неподдерживаемо выражение, код-блоком становится вся содержащая его инструкция (заголовок `if`/`for` —
вся составная инструкция; тело — по отдельным инструкциям).

| конструкция | пример | блок | статус |
|---|---|---|---|
| присваивание имени | `x = 1` | variables_set | блоки |
| присваивание атрибуту/элементу/распаковка | `self.x = 1; a, b = b, a` | bc_assign | блоки |
| составное присваивание | `x += 1; d[k] -= 2` | math_change / bc_augassign | блоки |
| аннотированное присваивание | `name: str = ''` | bc_annassign | блоки |
| цепочка присваиваний | `a = b = 0` | bc_raw_python | код-блок `bc_raw_python` |
| if / elif / else | `if a: … elif b: … else: …` | controls_if | блоки |
| while | `while i < n: …` | controls_whileUntil | блоки |
| for по range(a, b[, c]) | `for i in range(1, n):` | controls_for | блоки |
| for по коллекции | `for x in items:` | controls_forEach / bc_for | блоки |
| while/for … else | `for x in y: … else: …` | bc_raw_python | код-блок `bc_raw_python` |
| break / continue / pass | `break` | controls_flow_statements / bc_pass | блоки |
| функция верхнего уровня (простая сигнатура) | `def add(a, b): …` | procedures_defnoreturn / procedures_defreturn | блоки |
| функция с полной сигнатурой / вложенная / с декораторами | `def f(a, b=2, *args) -> int:` | bc_function | блоки |
| return | `return x` | bc_return | блоки |
| вызов функции/метода (позиционные и именованные аргументы) | `obj.m(1, k=2)` | bc_call / procedures_call* | блоки |
| print(x) / input(p) | `print(x)` | text_print / bc_input | блоки |
| класс (базовые классы, методы, атрибуты класса) | `class A(B): …` | bc_class / bc_method | блоки |
| класс с metaclass/keywords | `class A(metaclass=M):` | bc_raw_python | код-блок `bc_raw_python` |
| try / except / else / finally | `try: … except E as e: …` | bc_try_except | блоки |
| raise / assert | `raise E('x') from err` | bc_raise / bc_assert | блоки |
| import / from … import | `from a.b import c as d` | bc_import / bc_from_import | блоки |
| литералы: числа, строки, True/False/None | `1, 2.5, 'a', None` | math_number / bc_literal / text / logic_* | блоки |
| f-строки | `f'{x!r:>8}'` | bc_fstring | блоки |
| f-строка с вложенным выражением в формате | `f'{x:{w}}'` | bc_raw_python | код-блок `bc_raw_python` |
| арифметика, сравнения, and/or/not, тернарный оператор | `a + b * c if p else -d` | math_* / bc_binop / logic_* / bc_compare* | блоки |
| список, кортеж, словарь, индекс, срез, атрибут | `[1, 2], (a, b), {k: v}, a[1:2]` | lists_create_with / bc_tuple / bc_dict / bc_subscript / bc_slice / bc_attribute | блоки |
| множество, comprehension, lambda, генераторы, :=, *распаковка | `[x for x in y], lambda x: x` | bc_raw_python | код-блок `bc_raw_python` |
| with, async/await, yield, match, global/nonlocal, del, type | `with open(p) as f:` | bc_raw_python | код-блок `bc_raw_python` |
| комментарии на отдельной строке | `# заметка` | bc_comment | блоки |
| комментарий в конце строки инструкции/заголовка | `x = 1  # note` | комментарий блока (icons.comment) | блоки |
| комментарий внутри многострочного выражения | `f(
  a,  # c
)` | bc_raw_python | код-блок `bc_raw_python` |

Нормализация при round-trip (текст меняется, `ast.dump` — нет): пустые строки (2 вокруг def/class модуля, 1 вокруг
методов, 1 после docstring модуля и группы импортов), кавычки строк (двойные, если нет `"`), лишние скобки и
пробелы, переносы внутри многострочных выражений (выражение генерируется одной строкой), `# текст`
вместо `#текст`, `\r\n` → `\n`. Комментарий в конце строки вложенного тела, стоящий после тела с меньшим
отступом, переносится на уровень родителя.

## 5. Эталонные пары для frontend

`backend/tests/fixtures/blocks/<имя>.json` → `<имя>.py` (12 пар: переменные и арифметика, логика и условия, циклы,
функции, текст и ввод/вывод, коллекции, исключения, классы, модули, неподдерживаемое → код-блоки, evaluator.py
calc_engine, блоки только для генерации — `text_join`, `UNTIL`, `math_single ROOT`, AI, API, многострочный
комментарий блока). Требование: генератор frontend выдаёт **побайтно тот же** `.py` (vitest), backend проверяет
это в `tests/test_blocks_generate.py`. Для 11 пар импорт `.py` даёт ровно сохранённый `.json`.
`control/*.py` — контрольные программы для метрик (не пары).
