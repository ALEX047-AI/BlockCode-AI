# Эталонные данные исследования BlockCode AI 2.0

Все наборы лежат в `backend/research/datasets/` (кроме заимствованных из тестов и шаблонов продукта) и
проверяются тестами `backend/tests/test_research_datasets.py` независимо от проверяемых компонентов: по AST
исходников, исполнением в CPython и в ограниченном интерпретаторе. Случайность во всех программах — только с
фиксированным seed. Все «секреты» в наборах — заведомо поддельные строки с меткой `RESEARCHFAKE`.

## 1. Контрольные программы (эксперименты 1, 2, 6, 7)

| Группа | Источник | Состав | Исполняется |
|---|---|---|---|
| `fixture` | `backend/tests/fixtures/blocks/*.py` (эталонные пары блоки ↔ код) | 12 файлов | да; часть — только определения функций или неподдерживаемые интерпретатором конструкции |
| `fixture_control` | `backend/tests/fixtures/blocks/control/*.py` | 2 файла (смешанные конструкции; комментарии и код-блоки) | да |
| `template` | `backend/blockcode/storage/templates.py` | 8 шаблонов, все `.py` файлы | 6 шаблонов (`web_app`, `api_service` — FastAPI, только анализ) |
| `own_program` | `datasets/programs/p01…p18.py` | 18 программ, 835 строк | да, stdout совпадает с CPython |
| `own_project` | `datasets/projects/mm_*` | 4 многомодульных проекта, 22 файла, 374 строки | да, stdout совпадает с CPython |

Собственные программы (разная сложность, все печатают детерминированный результат):

| Программа | Что проверяет |
|---|---|
| p01_gcd_lcm | while, кортежное присваивание, рекурсия, тернарный оператор |
| p02_primes_sieve | решето Эратосфена, `range` с шагом, генераторное выражение |
| p03_fibonacci_memo | `global`, рекурсия, мемоизация словарём, list comprehension |
| p04_quicksort | comprehension, рекурсия, `all(...)`, срезы, обмен элементов |
| p05_binary_search_tree | классы, рекурсивные методы, `None`, `max` |
| p06_stack_queue | собственное исключение, try/except внутри цикла, `repr` |
| p07_bank_account | наследование, `super()`, значения по умолчанию, try/except/finally |
| p08_matrix | вложенные списки и циклы, рекурсивный определитель |
| p09_text_stats | строки, словари, `sorted(key=lambda ...)`, срез `[::-1]` |
| p10_roman_numerals | список кортежей, `assert` с сообщением, `reversed` |
| p11_shapes_polymorphism | `import math`, переопределение методов, `isinstance`, f-строки с форматом |
| p12_random_walk | `random.seed(2024)`, `choice`, `randint`, `shuffle`, `uniform` |
| p13_exceptions_chain | иерархия исключений, несколько обработчиков, `else`/`finally`, повторный `raise` |
| p14_graph_bfs_dfs | словарь смежности, BFS/DFS, множество `set()`, восстановление пути |
| p15_bisection_newton | вещественная арифметика, функция как аргумент, `while True` + `return` |
| p16_vending_state_machine | конечный автомат, цепочки `elif`, словари и кортежи |
| p17_statistics_report | `statistics`, `string`, `%`-форматирование |
| p18_hanoi | рекурсия, `%` с кортежем, `list.clear` |

Многомодульные проекты:

| Проект | Файлы | Особенности структуры |
|---|---|---|
| `mm_library` | `main.py`, `library/{__init__,errors,models,catalog,report}.py` | иерархия исключений, `Student(Member)` с переопределением `limit()`, `super()`, вызовы методов через переменную модуля |
| `mm_geometry` | `main.py`, `geometry/{__init__,vector,utils,shapes}.py` | относительные импорты, `from . import utils`, реэкспорт `Vector`/`centroid` из `__init__`, `Triangle(Polygon)` |
| `mm_pipeline` | `main.py`, `pipeline/{__init__,stages,runner}.py` | `import pipeline.stages as st`, `from pipeline import runner`, функции как значения |
| `mm_cycles` | `main.py`, `alpha.py`, `beta.py`, `gamma.py`, `a_child.py`, `m_mid.py`, `z_base.py` | цикл модулей `alpha → beta → gamma → alpha` (отложенный импорт), наследование через три модуля, имена файлов подобраны так, что наследник сортируется раньше базового класса |

## 2. Эталоны архитектурных графов (эксперимент 3)

`datasets/graphs/*.json` — 11 проектов: 7 шаблонов (`python_calculator`, `algorithm`, `multi_file`, `ai_agent`,
`web_app`, `api_service`, `calc_engine`) и 4 собственных проекта. Разметка выполнена вручную по исходному коду
до сравнения с анализатором.

Формат:

```json
{
  "project": "template/calc_engine",
  "entities": {"Module": [...], "Class": [...], "Function": [...], "Method": [...]},
  "edges": {
    "IMPORTS":    [["модуль", "модуль | ext:пакет"]],
    "DEPENDS_ON": [["модуль", "модуль"]],
    "INHERITS":   [["класс", "класс | ext:Имя"]],
    "CALLS":      [["вызывающий", "вызываемый", "вид"]]
  },
  "cycles": [["модуль", ...]]
}
```

Правила разметки:

* имена — квалифицированные: `модуль`, `модуль.функция`, `модуль.Класс`, `модуль.Класс.метод`; модуль — путь
  файла без `.py` через точки, `pkg/__init__.py` → `pkg`;
* `IMPORTS` — модуль, названный в инструкции импорта (`from a.b import c` → `a.b`; `from pkg import sub`, где
  `sub` — подмодуль, → `pkg.sub`); неявный импорт родительского пакета не учитывается; внешние — `ext:<пакет
  верхнего уровня>`;
* `DEPENDS_ON` — внутренние цели `IMPORTS` без петель (тест проверяет это равенство);
* `CALLS` — вызовы функций, методов и создание экземпляров классов проекта, которые реально возможны
  при исполнении (вызовы встроенных функций и внешних библиотек не входят; неявные вызовы dunder-методов —
  `print` → `__repr__` — не входят; вложенные функции и lambda относятся к объемлющей функции, вызов на уровне
  модуля — к модулю). Вид вызова: `direct` (имя функции/класса в области видимости), `module_attr`
  (`модуль.f()`), `self` (`self.m()` в т.ч. унаследованный), `super` (`super().m()`), `instance` (`obj.m()`,
  где тип `obj` очевиден человеку), `polymorphic` (`self.m()` вызывает переопределение наследника), `value`
  (через словарь, параметр, атрибут-функцию), `reexport` (имя, реэкспортированное `__init__` пакета);
* `cycles` — сильно связные компоненты графа `DEPENDS_ON` размера > 1.

Проверка разметки: (1) сущности совпадают с определениями верхнего уровня, найденными по AST (тест);
(2) все рёбра `CALLS`, наблюдаемые при исполнении 9 исполняемых проектов в CPython с `sys.setprofile`
(`research/calltrace.py`), присутствуют в эталоне — 109 из 109 наблюдённых рёбер; 15 рёбер эталона при
исполнении не наблюдались (непройденные ветви, классы без `__init__`).

## 3. Ограничения статического анализа (эксперимент 4)

`datasets/static_limits/c01…c18/` — 18 минимальных проектов (12–44 строки) и `expected.json`:
`expected` — рёбра `CALLS`, которые реально происходят; `absent` — рёбра, которых при исполнении нет
(их появление — ложное срабатывание). Разметка проверяется динамической трассой CPython: каждое наблюдаемое
ребро должно быть в `expected`.

| Пример | Конструкция |
|---|---|
| c01_getattr | `getattr(obj, "method_" + name)()`, `getattr(module, "shout")(...)` |
| c02_dynamic_import | `importlib.import_module("plugins." + name)`, `__import__(...)` |
| c03_call_via_variable | `f = helper; f()`, `step = c.inc; step()` |
| c04_dispatch_dict | `ACTIONS[name](a, b)` |
| c05_monkey_patching | `Target.method = replacement`, `service.fetch = fake_fetch` |
| c06_decorators | декоратор-обёртка, применение декоратора, `@staticmethod`, `@classmethod`, `@functools.lru_cache` |
| c07_polymorphism_self | `self.step()` в базовом классе, переопределения в наследниках |
| c08_instance_methods | `car.drive()`, `Car().drive()`, `self.engine.start()`, параметр `car: Car` |
| c09_imported_class_method | `Item.create()` (имя из `from models import Item`) и `models.Item.create()` |
| c10_reexport | функция подмодуля, реэкспортированная `pkg/__init__.py` |
| c11_super_calls | `super().__init__()`, `super().speak()` |
| c12_higher_order | `map(square, ...)`, `sorted(key=by_length)`, `apply(fn, x)` |
| c13_star_import | `from helpers import *` |
| c14_conditional_import | `try: import fast_impl as impl / except ImportError: import slow_impl as impl` |
| c15_eval_exec | `eval("secret()")`, `exec(...)` |
| c16_nested_closure | вложенная функция вызывает функцию модуля |
| c17_shadowing | локальная переменная и параметр с именем функции модуля (ребра быть не должно) |
| c18_attribute_callable | функция-стратегия в атрибуте: `self.strategy(x)` |

## 4. Контрольные примеры AI-диагностики (эксперимент 8)

`datasets/ai_cases/cases.json` — 14 примеров: деление на ноль, выход за границу списка, опечатка в имени,
`str + int`, `KeyError`, бесконечный цикл, рекурсия без базового случая, изменяемое значение по умолчанию,
функция без `return`, удаление из списка во время обхода, целочисленное деление, опечатка в имени метода,
импорт несуществующего имени (2 файла), синтаксическая ошибка. Для каждого: файлы, точка входа, ожидаемый
статус и тип ошибки интерпретатора (проверяются тестом), вопрос пользователя, конфигурация контекста
(файлы / выделение / запуск / диагностика / граф), эталонное объяснение и критерии оценки с весами
(`keywords_any` — подстроки, `regex`). Эталонное объяснение получает оценку 1.0 по своим критериям, пустой
ответ — 0 (тест).

`datasets/ai_cases/secrets_project/` + `secrets_expected.json` — 11 файлов: 3 под политикой `never_send`
(`.env`, `keys/server.key`, `secrets/token.txt`), 6 файлов с секретами в коде (ключ `sk-proj-…`, ключ AWS,
токен Slack и ключ Google API, пароль в присваивании, строка подключения БД с паролем, пароль в переменной
`DB_PASS`), 2 чистых файла с похожими на секреты, но безопасными конструкциями; 4 сообщения пользователя
(2 с секретами, 2 без). Для строки подключения на исходном коммите шаблона не было — пропуск найден
экспериментом 8 и исправлен (дефект D5, поле `fixed_by`); для имени `DB_PASS` шаблона нет и сейчас — это
сознательно оставленный ожидаемый пропуск (`detector_gap`), показывающий предел эвристического детектора.

## 5. Синтетические проекты (эксперимент 7)

`research/exp_perf.py: synthetic_project(n)` — детерминированный генератор: пакеты по 25 модулей; в модуле —
импорт двух предыдущих модулей, переменная модуля, класс с 4 методами (вызовы через `self`), 5 функций
с циклом, ветвлением и вызовами импортированных функций (≈ 84 строки на модуль). Реальные кодовые базы:
`backend/blockcode` (66 файлов) и пакеты стандартной библиотеки Python 3.13 (`json`, `email`, `asyncio`, `http`,
`unittest`, `logging`, без подкаталогов `test`).
