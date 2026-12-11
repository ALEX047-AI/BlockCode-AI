"""Шаблоны проектов BlockCode AI 2.0.

Все Python-исходники шаблонов (кроме web_app и api_service) запускаются ограниченным
интерпретатором: без ``with``/``async``/декораторов, импорт только ``math``/``statistics``/``random``
и модулей проекта. FastAPI-код в web_app и api_service — исходник проекта для анализа (APIEndpoint,
DataModel), интерпретатором он не исполняется.

``calc_engine`` — демонстрационный проект строго по docs/DESIGN/handoff/DEMO_DATA.json:
Evaluator.evaluate — строки 8–16 calculator/evaluator.py (``left = ...`` на строке 11),
apply_op — строки 3–10 calculator/ops.py, деление на ноль — строка 9 (ZeroDivisionError).
"""

from __future__ import annotations

from typing import Any

from ..errors import ValidationFailed
from .templates_demo import (
    API_MAIN,
    API_REPO,
    API_SCENARIO,
    API_VALIDATION,
    ARCH_HANDLERS,
    ARCH_INIT,
    ARCH_MAIN,
    ARCH_MODELS,
    ARCH_ORDERS,
    ARCH_PRICING,
    ARCH_REPOS,
    HELPER_WORKFLOW,
    LIB_DB,
    LIB_INIT,
    LIB_MAIN,
    TRIAGE_AI_WORKFLOW,
    TRIAGE_INIT,
    TRIAGE_MAIN,
    TRIAGE_RULES,
    TRIAGE_WORKFLOW,
    WEB_MAIN,
    WEB_SCENARIO,
    WEB_STORE,
)

WORKFLOWS_DIR = ".blockcode/workflows/"


def _src(text: str) -> str:
    """Убирает ведущий перевод строки литерала; файл заканчивается одним переводом строки."""
    return text.lstrip("\n").rstrip("\n") + "\n"


# ============================================================================ calc_engine (демо)

CALC_MAIN = _src('''
"""Точка входа демо-калькулятора: вычисляет набор выражений."""

from calculator import calculate
from calculator.errors import CalcError

EXPRESSIONS = ["2 * (3 + 4)", "2 ^ 10", "(1 + 2) * 3", "12 / (3 - 3)"]


def main():
    for text in EXPRESSIONS:
        try:
            print(text, "=", calculate(text))
        except CalcError as exc:
            print(text, "-> ошибка:", exc)


main()
''')

CALC_INIT = _src('''
"""Пакет калькулятора: публичная функция calculate(text)."""

from calculator.errors import CalcError
from calculator.evaluator import Evaluator
from calculator.parser import Parser
from calculator.tokenizer import tokenize


def calculate(text):
    tokens = tokenize(text)
    parser = Parser(tokens)
    root = parser.parse_expr()
    if parser.tokens[parser.pos][0] != "end":
        raise CalcError("Лишние символы в выражении")
    return Evaluator().evaluate(root)
''')

CALC_TOKENIZER = _src('''
"""Разбиение строки выражения на лексемы (kind, value)."""

from calculator.errors import CalcError

DIGITS = "0123456789."
SYMBOLS = "+-*/^()"


def tokenize(text):
    tokens = []
    i = 0
    while i < len(text):
        ch = text[i]
        if ch == " ":
            i += 1
        elif ch in DIGITS:
            start = i
            while i < len(text) and text[i] in DIGITS:
                i += 1
            tokens.append(("num", float(text[start:i])))
        elif ch in SYMBOLS:
            tokens.append(("op", ch))
            i += 1
        else:
            raise CalcError("Недопустимый символ: " + ch)
    tokens.append(("end", None))
    return tokens
''')

CALC_PARSER = _src('''
"""Синтаксический анализатор: строит дерево выражения из лексем.

Грамматика: expr = term (+|- term)*; term = power (*|/ power)*; power = atom (^ power)?;
atom = число | ( expr ) | - atom.
"""

from calculator.errors import CalcError


class Node:
    def __init__(self, kind, value=None, op=None, left=None, right=None):
        self.kind = kind
        self.value = value
        self.op = op
        self.left = left
        self.right = right


class Parser:
    def __init__(self, tokens):
        self.tokens = tokens
        self.pos = 0

    def parse_expr(self):
        node = self.parse_term()
        while self.tokens[self.pos] in (("op", "+"), ("op", "-")):
            op = self.tokens[self.pos][1]
            self.pos += 1
            node = Node("bin", op=op, left=node, right=self.parse_term())
        return node

    def parse_term(self):
        node = self.parse_power()
        while self.tokens[self.pos] in (("op", "*"), ("op", "/")):
            op = self.tokens[self.pos][1]
            self.pos += 1
            node = Node("bin", op=op, left=node, right=self.parse_power())
        return node

    def parse_power(self):
        base = self.parse_atom()
        if self.tokens[self.pos] == ("op", "^"):
            self.pos += 1
            return Node("bin", op="^", left=base, right=self.parse_power())
        return base

    def parse_atom(self):
        kind, value = self.tokens[self.pos]
        if kind == "num":
            self.pos += 1
            return Node("num", value=value)
        if kind == "op" and value == "(":
            self.pos += 1
            node = self.parse_expr()
            if self.tokens[self.pos] != ("op", ")"):
                raise CalcError("Ожидалась закрывающая скобка")
            self.pos += 1
            return node
        if kind == "op" and value == "-":
            self.pos += 1
            return Node("bin", op="-", left=Node("num", value=0.0), right=self.parse_atom())
        raise CalcError("Неожиданная лексема: " + str(value))
''')

CALC_ERRORS = _src('''
"""Ошибки калькулятора."""


class CalcError(Exception):
    """Ошибка разбора или вычисления выражения."""
''')

# Строки 8–16: Evaluator.evaluate; строка 11: left = ...; строка 15: вызов apply_op.
CALC_EVALUATOR = _src('''
"""Вычисление дерева выражения."""

from calculator.errors import CalcError
from calculator.ops import OPERATORS, apply_op


class Evaluator:
    def evaluate(self, node):
        if node.kind == "num":
            return node.value
        left = self.evaluate(node.left)
        right = self.evaluate(node.right)
        if node.op not in OPERATORS:
            raise CalcError("Неизвестная операция: " + str(node.op))
        result = apply_op(node.op, left, right)
        return result
''')

# Строки 3–10: apply_op; строка 9: деление (ZeroDivisionError при b == 0).
CALC_OPS = _src('''
"""Арифметические операции калькулятора."""

def apply_op(op, a, b):
    if op == "^":
        return a ** b
    if op == "*":
        return a * b
    if op == "/":
        return a / b
    return a + b if op == "+" else a - b


OPERATORS = "+-*/^"
''')

CALC_TESTS = _src('''
"""Тесты вычислителя (запуск: pytest). Деление на ноль пока не обрабатывается — 4 из 5."""

from calculator import calculate
from calculator.errors import CalcError


def test_precedence():
    assert calculate("2 * (3 + 4)") == 14.0


def test_power():
    assert calculate("2 ^ 10") == 1024.0


def test_parentheses():
    assert calculate("(1 + 2) * 3") == 9.0


def test_unary_minus():
    assert calculate("-3 + 5") == 2.0


def test_division_by_zero_is_calc_error():
    try:
        calculate("12 / (3 - 3)")
    except CalcError:
        return
    except ZeroDivisionError:
        raise AssertionError("ожидалась CalcError, получена ZeroDivisionError")
    raise AssertionError("ожидалась CalcError")
''')

CALC_PYPROJECT = _src('''
[project]
name = "calc-engine"
version = "0.3.0"
description = "Учебный калькулятор выражений (демо BlockCode AI 2.0)"
requires-python = ">=3.12"

[tool.pytest.ini_options]
testpaths = ["tests"]
''')

# ============================================================================ empty_python

EMPTY_MAIN = _src('''
"""Новый проект BlockCode."""


def main():
    print("Привет, BlockCode!")


main()
''')

# ============================================================================ python_calculator

SIMPLE_CALC = _src('''
"""Простой калькулятор: четыре действия и обработка деления на ноль."""


def add(a, b):
    return a + b


def subtract(a, b):
    return a - b


def multiply(a, b):
    return a * b


def divide(a, b):
    if b == 0:
        raise ValueError("Деление на ноль")
    return a / b


OPERATIONS = {"+": add, "-": subtract, "*": multiply, "/": divide}


def calculate(a, op, b):
    if op not in OPERATIONS:
        raise ValueError("Неизвестная операция: " + op)
    return OPERATIONS[op](a, b)


def main():
    examples = [(7, "+", 5), (10, "-", 4), (6, "*", 7), (9, "/", 3), (1, "/", 0)]
    for a, op, b in examples:
        try:
            print(a, op, b, "=", calculate(a, op, b))
        except ValueError as exc:
            print(a, op, b, "-> ошибка:", exc)


main()
''')

# ============================================================================ algorithm (algo_lab)

ALGO_SORTING = _src('''
"""Сортировки с записью шагов для пошагового просмотра."""


def bubble_sort(items):
    data = list(items)
    steps = []
    n = len(data)
    for i in range(n):
        swapped = False
        for j in range(n - i - 1):
            if data[j] > data[j + 1]:
                data[j], data[j + 1] = data[j + 1], data[j]
                swapped = True
                steps.append(list(data))
        if not swapped:
            break
    return data, steps


def insertion_sort(items):
    data = list(items)
    steps = []
    for i in range(1, len(data)):
        key = data[i]
        j = i - 1
        while j >= 0 and data[j] > key:
            data[j + 1] = data[j]
            j -= 1
        data[j + 1] = key
        steps.append(list(data))
    return data, steps


def merge(left, right):
    result = []
    i = 0
    j = 0
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:
            result.append(left[i])
            i += 1
        else:
            result.append(right[j])
            j += 1
    return result + left[i:] + right[j:]


def merge_sort(items):
    if len(items) <= 1:
        return list(items)
    middle = len(items) // 2
    return merge(merge_sort(items[:middle]), merge_sort(items[middle:]))
''')

ALGO_SEARCH = _src('''
"""Алгоритмы поиска."""


def linear_search(items, target):
    for index, value in enumerate(items):
        if value == target:
            return index
    return -1


def binary_search(items, target):
    low = 0
    high = len(items) - 1
    probes = 0
    while low <= high:
        probes += 1
        middle = (low + high) // 2
        if items[middle] == target:
            return middle, probes
        if items[middle] < target:
            low = middle + 1
        else:
            high = middle - 1
    return -1, probes
''')

ALGO_MAIN = _src('''
"""Algorithm Explorer: сравнение сортировок и поиска на случайных данных."""

import random

from algorithms.search import binary_search, linear_search
from algorithms.sorting import bubble_sort, insertion_sort, merge_sort


def main():
    random.seed(42)
    numbers = []
    for _ in range(8):
        numbers.append(random.randint(1, 99))
    print("Исходные данные:", numbers)
    sorted_numbers, steps = bubble_sort(numbers)
    print("Пузырёк:", sorted_numbers, "обменов:", len(steps))
    for step in steps[:3]:
        print("  шаг:", step)
    result, steps = insertion_sort(numbers)
    print("Вставками:", result, "шагов:", len(steps))
    print("Слиянием:", merge_sort(numbers))
    target = sorted_numbers[5]
    print("Линейный поиск", target, "->", linear_search(numbers, target))
    index, probes = binary_search(sorted_numbers, target)
    print("Бинарный поиск", target, "-> индекс", index, "проб:", probes)


main()
''')

# ============================================================================ multi_file (inventory_cli)

INV_MODELS = _src('''
"""Модели склада."""


class Item:
    def __init__(self, sku, name, quantity, price):
        self.sku = sku
        self.name = name
        self.quantity = quantity
        self.price = price

    def total(self):
        return self.quantity * self.price


class Inventory:
    def __init__(self):
        self.items = {}

    def add(self, item):
        if item.sku in self.items:
            self.items[item.sku].quantity += item.quantity
        else:
            self.items[item.sku] = item

    def remove(self, sku, quantity):
        item = self.items.get(sku)
        if item is None:
            raise KeyError("Нет товара " + sku)
        if item.quantity < quantity:
            raise ValueError("Недостаточно товара " + sku)
        item.quantity -= quantity

    def low_stock(self, threshold):
        return [item for item in self.items.values() if item.quantity < threshold]
''')

INV_STORAGE = _src('''
"""Загрузка начальных данных склада."""

from inventory.models import Inventory, Item

SAMPLE = [
    {"sku": "A-100", "name": "Карандаш", "quantity": 120, "price": 15.0},
    {"sku": "B-200", "name": "Тетрадь", "quantity": 40, "price": 65.5},
    {"sku": "C-300", "name": "Ластик", "quantity": 8, "price": 22.0},
]


def load_inventory(rows):
    inventory = Inventory()
    for row in rows:
        inventory.add(Item(row["sku"], row["name"], row["quantity"], row["price"]))
    return inventory
''')

INV_REPORT = _src('''
"""Отчёты по складу."""


def total_value(inventory):
    return sum(item.total() for item in inventory.items.values())


def format_report(inventory):
    lines = []
    for sku in sorted(inventory.items):
        item = inventory.items[sku]
        lines.append(sku + "  " + item.name + "  x" + str(item.quantity))
    lines.append("Итого: " + str(round(total_value(inventory), 2)))
    return "\\n".join(lines)
''')

INV_INIT = _src('''
"""Пакет учёта склада."""
''')

INV_MAIN = _src('''
"""Inventory CLI: выполнение команд над складом."""

from inventory.report import format_report
from inventory.storage import SAMPLE, load_inventory

COMMANDS = [("remove", "A-100", 20), ("remove", "C-300", 5), ("remove", "B-200", 100)]


def run_command(inventory, command):
    action, sku, quantity = command
    if action == "remove":
        inventory.remove(sku, quantity)
        return "Списано " + str(quantity) + " шт. " + sku
    return "Неизвестная команда " + action


def main():
    inventory = load_inventory(SAMPLE)
    for command in COMMANDS:
        try:
            print(run_command(inventory, command))
        except ValueError as exc:
            print("Ошибка:", exc)
    print(format_report(inventory))
    print("Мало на складе:", [item.sku for item in inventory.low_stock(10)])


main()
''')

# ============================================================================ ai_agent (code_helper)

HELPER_RULES = _src('''
"""Правила проверки кода: простые эвристики без выполнения кода."""

MAX_LINE = 100


def long_lines(source):
    found = []
    for number, line in enumerate(source.split("\\n"), start=1):
        if len(line) > MAX_LINE:
            found.append(number)
    return found


def missing_docstrings(source):
    lines = source.split("\\n")
    found = []
    for index, line in enumerate(lines):
        stripped = line.strip()
        if stripped.startswith("def ") or stripped.startswith("class "):
            following = lines[index + 1].strip() if index + 1 < len(lines) else ""
            if not following.startswith(\'"""\'):
                found.append(stripped.split("(")[0].split(":")[0])
    return found


def todo_comments(source):
    return [n for n, line in enumerate(source.split("\\n"), start=1) if "TODO" in line]
''')

HELPER_AGENT = _src('''
"""Агент-помощник: выбирает инструмент по запросу и формирует ответ.

LLM-узел подключается в workflow .blockcode/workflows/code_helper.json; без AI агент работает
на правилах из helper.rules.
"""

from helper.rules import long_lines, missing_docstrings, todo_comments


class Tool:
    def __init__(self, name, keywords, func):
        self.name = name
        self.keywords = keywords
        self.func = func

    def matches(self, request):
        return any(word in request.lower() for word in self.keywords)


class CodeHelper:
    def __init__(self):
        self.tools = [
            Tool("long_lines", ["длин", "long"], long_lines),
            Tool("docstrings", ["документ", "docstring"], missing_docstrings),
            Tool("todo", ["todo", "задач"], todo_comments),
        ]
        self.history = []

    def handle(self, request, source):
        selected = [tool for tool in self.tools if tool.matches(request)] or self.tools
        answer = {}
        for tool in selected:
            answer[tool.name] = tool.func(source)
        self.history.append((request, answer))
        return answer
''')

HELPER_INIT = _src('''
"""Пакет помощника по коду."""
''')

HELPER_MAIN = _src('''
"""AI Code Assistant: демонстрация агента на правилах."""

from helper.agent import CodeHelper

SAMPLE = "def area(r):\\n    return 3.14 * r * r  # TODO: math.pi\\n\\nclass Shape:\\n    pass\\n"


def main():
    helper = CodeHelper()
    for request in ["Где нет документации?", "Найди TODO", "Проверь всё"]:
        print(request, "->", helper.handle(request, SAMPLE))


main()
''')

# ============================================================================ web_app (task_board_app)

WEB_MODELS = _src('''
"""Модели данных Task Board."""

from pydantic import BaseModel


class TaskCreate(BaseModel):
    title: str
    column: str = "todo"


class Task(BaseModel):
    id: int
    title: str
    column: str
    done: bool = False
''')

WEB_INDEX = _src('''
<!doctype html>
<html lang="ru">
<head><meta charset="utf-8"><title>Task Board</title></head>
<body>
  <h1>Task Board</h1>
  <form id="new"><input name="title" placeholder="Новая задача" required><button>Добавить</button></form>
  <ul id="tasks"></ul>
  <script>
    async function load() {
      const res = await fetch("/api/tasks");
      const list = document.getElementById("tasks");
      list.innerHTML = "";
      for (const t of await res.json()) {
        const li = document.createElement("li");
        li.textContent = (t.done ? "✓ " : "") + t.title;
        list.appendChild(li);
      }
    }
    document.getElementById("new").addEventListener("submit", async (e) => {
      e.preventDefault();
      const title = new FormData(e.target).get("title");
      await fetch("/api/tasks", {method: "POST", headers: {"Content-Type": "application/json"},
                                 body: JSON.stringify({title})});
      e.target.reset();
      load();
    });
    load();
  </script>
</body>
</html>
''')

# ============================================================================ api_service

API_SCHEMAS = _src('''
"""Схемы запросов и ответов."""

from pydantic import BaseModel, Field


class NoteIn(BaseModel):
    title: str = Field(min_length=1, max_length=200)
    body: str = ""
    tags: list[str] = []


class Note(NoteIn):
    id: int
''')

def _readme(title: str, body: str) -> str:
    return f"# {title}\n\n{body.strip()}\n"


def demo_readme(tpl: dict[str, Any]) -> str:
    """README.md демо-проекта (ru) из метаданных шаблона: назначение, запуск, ожидаемый результат, сценарий."""
    meta = tpl["meta"]
    parts = [f"# {tpl['name']}", "", "> Демонстрационный проект BlockCode AI 2.0. Исходники рабочие, результаты ниже "
             "получены реальным исполнением в песочнице BlockCode.", "", "## Назначение", "", meta["purpose"], "",
             "## Как запустить", "", meta["run"], ""]
    if tpl.get("expected_stdout"):
        status = tpl.get("expected_status", "ok")
        tail = "" if status == "ok" else f" Исполнение завершается со статусом `{status}` (см. сценарий)."
        parts += ["## Ожидаемый результат", "", f"Вывод `main.py` (контрольные данные).{tail}", "",
                  "```text", tpl["expected_stdout"].rstrip("\n"), "```", ""]
    parts += ["## Сценарий демонстрации", ""]
    parts += [f"{i}. {step}" for i, step in enumerate(meta["scenario"], 1)]
    if meta.get("notes"):
        parts += ["", "## Ограничения и примечания", ""] + [f"- {n}" for n in meta["notes"]]
    return "\n".join(parts) + "\n"


_RUN_PY = "Откройте `main.py` и нажмите «Запустить» (Live Execution или Code Studio). Проект исполняется " \
          "ограниченным интерпретатором BlockCode в отдельном процессе-песочнице."

TEMPLATES: dict[str, dict[str, Any]] = {
    "empty_python": {
        "name": "Пустой Python-проект", "kind": "python", "slug": "",
        "name_en": "Empty Python project", "description_en": "Minimal project with main.py",
        "description": "Минимальный проект с main.py",
        "files": {"main.py": EMPTY_MAIN},
    },
    "python_calculator": {
        "name": "Python Calculator (простой)", "kind": "python", "slug": "", "demo": True, "blocks": True,
        "name_en": "Python Calculator (simple)",
        "description": "Однофайловый калькулятор: функции, словарь операций, обработка ошибок",
        "description_en": "Single-file calculator: functions, an operations dictionary and error handling",
        "files": {"main.py": SIMPLE_CALC},
        "meta": {"purpose": "Первое знакомство с BlockCode: четыре функции, словарь операций и обработка деления "
                            "на ноль. Файл полностью преобразуется в блоки Blockly.",
                 "run": _RUN_PY,
                 "scenario": ["Создайте проект из шаблона и откройте Block Studio — `main.py` показан блоками.",
                              "Запустите проект: пять примеров, последний — деление на ноль с понятной ошибкой.",
                              "Измените блок операции и убедитесь, что код в Code Studio обновился."]},
    },
    "algorithm": {
        "name": "Algorithm Explorer", "kind": "algorithm", "slug": "algo_lab", "demo": True, "blocks": True,
        "name_en": "Algorithm Explorer",
        "description": "Сортировки и поиск с пошаговой записью состояний",
        "description_en": "Sorting and searching with step-by-step state recording",
        "files": {"main.py": ALGO_MAIN, "algorithms/__init__.py": _src('"""Алгоритмы."""'),
                  "algorithms/sorting.py": ALGO_SORTING, "algorithms/search.py": ALGO_SEARCH},
        "meta": {"purpose": "Пошаговое исследование алгоритмов: пузырёк, вставки, слияние, линейный и бинарный "
                            "поиск. Удобен для Live Execution (шаги, переменные, стек вызовов).",
                 "run": _RUN_PY,
                 "scenario": ["Запустите `main.py` в Live Execution и пройдите шаги `bubble_sort`.",
                              "Откройте Architecture Map: `main` вызывает функции модулей `sorting` и `search`.",
                              "Откройте `algorithms/search.py` в Block Studio."],
                 "notes": ["Случайные данные фиксированы `random.seed(42)` — вывод воспроизводим."]},
    },
    "multi_file": {
        "name": "Multi-file Python App", "kind": "multi_file", "slug": "inventory_cli", "demo": True,
        "name_en": "Multi-file Python Project",
        "description": "Учёт склада: несколько модулей, классы, импорты",
        "description_en": "Warehouse inventory: several modules, classes and imports",
        "files": {"main.py": INV_MAIN, "inventory/__init__.py": INV_INIT, "inventory/models.py": INV_MODELS,
                  "inventory/storage.py": INV_STORAGE, "inventory/report.py": INV_REPORT},
        "meta": {"purpose": "Проект из нескольких модулей: классы `Item` и `Inventory`, загрузка данных, отчёт. "
                            "Показывает импорты между файлами и вызовы между модулями.",
                 "run": _RUN_PY,
                 "scenario": ["Запустите `main.py`: две команды списания выполняются, третья отклоняется.",
                              "В Architecture Map найдите связи `main → inventory.storage → inventory.models`.",
                              "Переименуйте метод в Code Studio и посмотрите, как изменился граф."]},
    },
    "architecture": {
        "name": "Architecture Analysis", "kind": "architecture", "slug": "shop_arch", "demo": True,
        "name_en": "Architecture Analysis",
        "description": "Слоистый интернет-магазин: домен, репозитории, сервисы, API — для Architecture Map",
        "description_en": "Layered online shop (domain, repositories, services, API) for the Architecture Map",
        "files": {"main.py": ARCH_MAIN, "shop/__init__.py": ARCH_INIT,
                  "shop/domain/__init__.py": _src('"""Доменный слой."""'), "shop/domain/models.py": ARCH_MODELS,
                  "shop/repositories.py": ARCH_REPOS,
                  "shop/services/__init__.py": _src('"""Сервисный слой."""'),
                  "shop/services/pricing.py": ARCH_PRICING, "shop/services/orders.py": ARCH_ORDERS,
                  "shop/api/__init__.py": _src('"""Слой API."""'), "shop/api/handlers.py": ARCH_HANDLERS},
        "meta": {"purpose": "Пример для анализа архитектуры: четыре слоя (api → services → repositories → domain) "
                            "с однонаправленными зависимостями. UPG показывает модули, классы и вызовы.",
                 "run": _RUN_PY,
                 "scenario": ["Откройте Architecture Map: слои и связи IMPORTS/CALLS между ними.",
                              "Выберите `OrderService.place_order` и посмотрите входящие и исходящие связи.",
                              "Запустите `main.py`: два заказа оформлены, два отклонены с ошибкой 422.",
                              "После запуска на карте появляются динамические связи (execution)."]},
    },
    "ai_agent": {
        "name": "AI Code Assistant", "kind": "agent", "slug": "code_helper", "demo": True,
        "name_en": "AI Code Assistant",
        "description": "Помощник по коду: правила работают без AI, пояснение LLM — только при подключённом AI",
        "description_en": "Code helper: rules work without AI; the LLM explanation needs a connected AI provider",
        "files": {"main.py": HELPER_MAIN, "helper/__init__.py": HELPER_INIT, "helper/rules.py": HELPER_RULES,
                  "helper/agent.py": HELPER_AGENT, ".blockcode/workflows/code_helper.json": HELPER_WORKFLOW},
        "meta": {"purpose": "Агент-помощник по коду. Детерминированная часть (поиск длинных строк, TODO, функций "
                            "без документации) работает без AI. Workflow `Code Helper` в Agent Studio передаёт "
                            "замечания LLM-узлу для пояснения.",
                 "run": _RUN_PY + " Workflow `Code Helper` загружается в Agent Studio при создании проекта.",
                 "scenario": ["Запустите `main.py`: три запроса обрабатываются правилами без AI.",
                              "Откройте Agent Studio → `Code Helper` и запустите его с текстом кода.",
                              "Без подключения AI узел «Правила» выполняется, а LLM-узел и запуск получают "
                              "статус blocked с причиной — ответ не имитируется.",
                              "Подключите AI в AI Connection Manager и повторите запуск."],
                 "notes": ["AI-часть требует подключения провайдера и согласия на передачу данных."]},
    },
    "agent_workflow": {
        "name": "AI Agent Workflow", "kind": "agent", "slug": "ticket_triage", "demo": True,
        "name_en": "AI Agent Workflow",
        "description": "Разбор обращений: workflow без AI (песочница, маршрутизация) и workflow с LLM-узлом",
        "description_en": "Ticket triage: a no-AI workflow (sandbox, routing) and a workflow with an LLM node",
        "files": {"main.py": TRIAGE_MAIN, "triage/__init__.py": TRIAGE_INIT, "triage/rules.py": TRIAGE_RULES,
                  ".blockcode/workflows/ticket_triage.json": TRIAGE_WORKFLOW,
                  ".blockcode/workflows/ticket_reply_ai.json": TRIAGE_AI_WORKFLOW},
        "meta": {"purpose": "Демонстрация Agent Studio. `Ticket Triage (без AI)`: Trigger → Input → Restricted Code "
                            "→ Router → Prompt → Output, полностью работает без AI. `Ticket Reply (AI)`: LLM-узел "
                            "и подтверждение человеком; без подключения AI запуск честно получает статус blocked.",
                 "run": _RUN_PY + " Оба workflow загружаются в Agent Studio при создании проекта.",
                 "scenario": ["Запустите `main.py`: четыре обращения разобраны правилами.",
                              "Agent Studio → `Ticket Triage (без AI)` → запуск с текстом «Не проходит оплата»: "
                              "результат — команда «Финансы».",
                              "Запустите `Ticket Reply (AI)` без AI: статус blocked и причина в журнале.",
                              "С подключённым AI запуск останавливается на Human Approval до решения оператора."]},
    },
    "web_app": {
        "name": "Web Application Builder", "kind": "web", "slug": "task_board_app", "demo": True,
        "name_en": "Web Application Builder",
        "description": "Task Board: FastAPI-код + модель App Builder «todo_app» (генерация, preview, экспорт)",
        "description_en": "Task Board: FastAPI code plus the App Builder model “todo_app” (generate, preview, export)",
        "app_sample": "todo",
        "files": {"main.py": WEB_SCENARIO, "app/__init__.py": _src('"""Приложение Task Board."""'),
                  "app/main.py": WEB_MAIN, "app/models.py": WEB_MODELS, "app/store.py": WEB_STORE,
                  "static/index.html": WEB_INDEX, "requirements.txt": "fastapi>=0.115\nuvicorn>=0.30\n"},
        "meta": {"purpose": "Веб-приложение «список задач» в двух видах: написанный вручную FastAPI-код "
                            "(анализируется, логика хранилища исполняется `main.py`) и модель App Builder "
                            "`todo_app`, из которой генерируется самостоятельное приложение FastAPI + SQLite.",
                 "run": _RUN_PY + " FastAPI-сервер вручную: `pip install -r requirements.txt && "
                                  "uvicorn app.main:app`.",
                 "scenario": ["Запустите `main.py`: логика хранилища задач без веб-сервера.",
                              "Откройте App Builder: UI Designer, Backend Designer, API Designer, Database Designer "
                              "показывают модель `todo_app`.",
                              "Preview: интерфейс в песочнице iframe, запросы API записываются в журнал.",
                              "Export: проверки и zip; распакуйте, `pip install -r requirements.txt`, `./run.sh` — "
                              "задачи создаются, отмечаются (PATCH) и удаляются."]},
    },
    "api_service": {
        "name": "API Service", "kind": "api", "slug": "notes_api", "demo": True,
        "name_en": "API Service",
        "description": "REST API заметок с проверкой данных + модель App Builder «contacts_api» (ошибки 422)",
        "description_en": "Notes REST API with data validation plus the App Builder model “contacts_api” (422 errors)",
        "app_sample": "validated_api",
        "files": {"main.py": API_SCENARIO, "service/__init__.py": _src('"""Сервис заметок."""'),
                  "service/main.py": API_MAIN, "service/schemas.py": API_SCHEMAS,
                  "service/validation.py": API_VALIDATION, "service/repository.py": API_REPO,
                  "requirements.txt": "fastapi>=0.115\nuvicorn>=0.30\n"},
        "meta": {"purpose": "API-сервис с проверкой входных данных. Правила проверки — чистый Python "
                            "(`service/validation.py`), их исполняет `main.py`. Модель App Builder `contacts_api` "
                            "генерирует сервис регистрации: имя, e-mail (регулярное выражение), возраст "
                            "(диапазон); неверные данные → 422, повтор e-mail → 409.",
                 "run": _RUN_PY + " FastAPI-сервер вручную: `uvicorn service.main:app`.",
                 "scenario": ["Запустите `main.py`: одна заметка создана, четыре запроса отклонены (422).",
                              "Откройте App Builder → API Designer: маршруты, коды ошибок, модели.",
                              "Export → запуск → `POST /api/contacts` с неверным e-mail возвращает 422."]},
    },
    "database_app": {
        "name": "Database Application", "kind": "database", "slug": "library_db", "demo": True,
        "name_en": "Database Application",
        "description": "Библиотека: авторы и книги, внешний ключ, уникальность, каскад; модель App Builder на SQLite",
        "description_en": "Library: authors and books with a foreign key, uniqueness and cascade; App Builder on SQLite",
        "app_sample": "library_db",
        "files": {"main.py": LIB_MAIN, "library/__init__.py": LIB_INIT, "library/db.py": LIB_DB},
        "meta": {"purpose": "Приложение с базой данных. `main.py` показывает ограничения целостности на мини-СУБД "
                            "в памяти. Модель App Builder `library_db` (Database Designer: authors ← books) "
                            "генерирует приложение на SQLite: данные сохраняются между перезапусками.",
                 "run": _RUN_PY,
                 "scenario": ["Запустите `main.py`: повтор автора и книга без автора отклонены, удаление автора "
                              "удаляет его книги.",
                              "Откройте App Builder → Database Designer: сущности, PK/FK, диаграмма.",
                              "Export → запуск → добавьте автора и книгу, перезапустите сервер — данные на месте."]},
    },
    "calc_engine": {
        "name": "Python Calculator", "kind": "demo", "slug": "calc_engine", "demo": True,
        "name_en": "Python Calculator",
        "description": "Демо-проект: калькулятор выражений (токенизатор, парсер, вычислитель)",
        "description_en": "Demo project: expression calculator (tokenizer, parser, evaluator)",
        "settings": {"analysis": {"exclude": ["tests/**"]}},
        "files": {"main.py": CALC_MAIN, "calculator/__init__.py": CALC_INIT,
                  "calculator/tokenizer.py": CALC_TOKENIZER, "calculator/parser.py": CALC_PARSER,
                  "calculator/errors.py": CALC_ERRORS, "calculator/evaluator.py": CALC_EVALUATOR,
                  "calculator/ops.py": CALC_OPS, "tests/test_evaluator.py": CALC_TESTS,
                  "pyproject.toml": CALC_PYPROJECT},
        "meta": {"purpose": "Основной демо-проект по DEMO_DATA: калькулятор выражений из токенизатора, парсера и "
                            "вычислителя. Используется во всех студиях и в App Builder (модель `calc_web`).",
                 "run": _RUN_PY,
                 "scenario": ["Запустите `main.py`: три выражения вычислены, на `12 / (3 - 3)` исполнение "
                              "останавливается с ZeroDivisionError в `calculator/ops.py:9` — это намеренный дефект "
                              "демо (DEMO_DATA), исправляемый через changeset.",
                              "Live Execution: остановитесь в `Evaluator.evaluate` и посмотрите переменные.",
                              "Architecture Map: путь `main → calculate → Parser → Evaluator → apply_op`.",
                              "App Builder → «Загрузить демо calc_web» → Preview и Export."]},
    },
}

# Контрольные данные: вывод main.py при реальном исполнении в песочнице (проверяется тестом test_demo_projects).
EXPECTED_STDOUT: dict[str, str] = {
    'python_calculator': (
        '7 + 5 = 12\n'
        '10 - 4 = 6\n'
        '6 * 7 = 42\n'
        '9 / 3 = 3.0\n'
        '1 / 0 -> ошибка: Деление на ноль\n'
    ),
    'algorithm': (
        'Исходные данные: [82, 15, 4, 95, 36, 32, 29, 18]\n'
        'Пузырёк: [4, 15, 18, 29, 32, 36, 82, 95] обменов: 17\n'
        '  шаг: [15, 82, 4, 95, 36, 32, 29, 18]\n'
        '  шаг: [15, 4, 82, 95, 36, 32, 29, 18]\n'
        '  шаг: [15, 4, 82, 36, 95, 32, 29, 18]\n'
        'Вставками: [4, 15, 18, 29, 32, 36, 82, 95] шагов: 7\n'
        'Слиянием: [4, 15, 18, 29, 32, 36, 82, 95]\n'
        'Линейный поиск 36 -> 4\n'
        'Бинарный поиск 36 -> индекс 5 проб: 2\n'
    ),
    'multi_file': (
        'Списано 20 шт. A-100\n'
        'Списано 5 шт. C-300\n'
        'Ошибка: Недостаточно товара B-200\n'
        'A-100  Карандаш  x100\n'
        'B-200  Тетрадь  x40\n'
        'C-300  Ластик  x3\n'
        'Итого: 4186.0\n'
        "Мало на складе: ['C-300']\n"
    ),
    'architecture': (
        "Анна -> {'status': 201, 'order_id': 'ORD-1', 'total': 1008.0, 'lines': 2}\n"
        "Борис -> {'status': 201, 'order_id': 'ORD-2', 'total': 370.0, 'lines': 1}\n"
        'Вера -> {\'status\': 422, \'error\': "\'Товар не найден: XX-9\'"}\n'
        "Глеб -> {'status': 422, 'error': 'Количество должно быть больше нуля'}\n"
        'Заказов сохранено: 2\n'
    ),
    'ai_agent': (
        "Где нет документации? -> {'docstrings': ['def area', 'class Shape']}\n"
        "Найди TODO -> {'todo': [2]}\n"
        "Проверь всё -> {'long_lines': [], 'docstrings': ['def area', 'class Shape'], 'todo': [2]}\n"
    ),
    'agent_workflow': (
        'billing high Финансы | Срочно! Не проходит оплата картой\n'
        'bug normal Разработка | Приложение падает при открытии отчёта\n'
        'access normal Поддержка | Забыл пароль от личного кабинета\n'
        'other normal Поддержка | Подскажите график работы\n'
    ),
    'web_app': (
        'Ошибка: Название задачи не должно быть пустым\n'
        '1 Сверстать главную done True\n'
        'Задач: 1\n'
    ),
    'api_service': (
        "201 {'id': 1, 'title': 'Купить хлеб', 'body': '', 'tags': ['дом']}\n"
        "422 ['title: обязательное поле']\n"
        "422 ['tags: только буквы и цифры']\n"
        "422 ['title: длиннее 200 символов']\n"
        "422 ['tags: ожидается список']\n"
        'Заметок с тегом дом: 1\n'
    ),
    'database_app': (
        'Отклонено: authors.name должно быть уникальным\n'
        'Отклонено: books.author_id: нет записи в authors\n'
        'Книг: 2 авторов: 2\n'
        'После удаления автора Чехов — книг: 1\n'
        "Каталог: ['Война и мир']\n"
    ),
    'calc_engine': (
        '2 * (3 + 4) = 14.0\n'
        '2 ^ 10 = 1024.0\n'
        '(1 + 2) * 3 = 9.0\n'
    ),
}
# Статус исполнения main.py: calc_engine намеренно завершается ZeroDivisionError (DEMO_DATA: run-0412, ops.py:9) —
# на этой ошибке демонстрируются Live Execution и AI changeset; остальные демо завершаются успешно.
EXPECTED_STATUS: dict[str, str] = {"calc_engine": "error"}

for _tid, _tpl in TEMPLATES.items():
    if "meta" in _tpl:
        _tpl["expected_stdout"] = EXPECTED_STDOUT.get(_tid, "")
        _tpl["expected_status"] = EXPECTED_STATUS.get(_tid, "ok")
        _tpl["files"]["README.md"] = demo_readme({"id": _tid, **_tpl})


def get_template(template_id: str) -> dict[str, Any]:
    tpl = TEMPLATES.get(template_id)
    if tpl is None:
        raise ValidationFailed("Неизвестный шаблон проекта", code="unknown_template",
                               details={"template_id": template_id, "available": list(TEMPLATES)})
    return {"id": template_id, **tpl}


def list_templates() -> list[dict[str, Any]]:
    return [{"id": tid, "name": t["name"], "description": t["description"], "kind": t["kind"],
             "files": len(t["files"]), "demo": bool(t.get("demo")), "name_en": t.get("name_en", t["name"]),
             "description_en": t.get("description_en", t["description"]), "blocks": bool(t.get("blocks")),
             "app_model": t.get("app_sample"),
             "workflows": sorted(p for p in t["files"] if p.startswith(WORKFLOWS_DIR) and p.endswith(".json"))}
            for tid, t in TEMPLATES.items()]
