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

import json
from typing import Any

from ..errors import ValidationFailed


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
    numbers = [random.randint(1, 99) for _ in range(8)]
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

HELPER_WORKFLOW = json.dumps({
    "id": "code_helper", "name": "Code Helper", "description": "Заготовка агента: запрос → инструменты → ответ",
    "version": 1,
    "nodes": [
        {"id": "n1", "type": "trigger", "title": "Запрос", "config": {}, "position": {"x": 0, "y": 0}},
        {"id": "n2", "type": "restricted_code", "title": "Правила", "config": {"entry": "helper/agent.py"},
         "position": {"x": 220, "y": 0}},
        {"id": "n3", "type": "llm", "title": "Пояснение (AI)", "config": {"prompt": "Объясни замечания"},
         "position": {"x": 440, "y": 0}},
        {"id": "n4", "type": "output", "title": "Ответ", "config": {}, "position": {"x": 660, "y": 0}},
    ],
    "edges": [
        {"id": "e1", "source": "n1", "source_port": "out", "target": "n2", "target_port": "in"},
        {"id": "e2", "source": "n2", "source_port": "out", "target": "n3", "target_port": "in"},
        {"id": "e3", "source": "n3", "source_port": "out", "target": "n4", "target_port": "in"},
    ],
    "permissions": {"tools": [], "api_hosts": [], "allow_llm": True, "allow_restricted_code": True},
    "limits": {"max_steps": 100, "timeout_s": 30, "max_llm_calls": 3},
}, ensure_ascii=False, indent=2) + "\n"

# ============================================================================ web_app (task_board_app)

WEB_MAIN = _src('''
"""Task Board: веб-приложение FastAPI (исходник для анализа, не исполняется интерпретатором)."""

from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles

from app.models import Task, TaskCreate
from app.store import TaskStore

app = FastAPI(title="Task Board")
store = TaskStore()


@app.get("/api/tasks")
def list_tasks() -> list[Task]:
    return store.list()


@app.post("/api/tasks")
def create_task(data: TaskCreate) -> Task:
    return store.create(data)


@app.patch("/api/tasks/{task_id}/done")
def complete_task(task_id: int) -> Task:
    task = store.complete(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return task


app.mount("/", StaticFiles(directory="static", html=True), name="static")
''')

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

WEB_STORE = _src('''
"""Хранилище задач в памяти."""

from app.models import Task, TaskCreate


class TaskStore:
    def __init__(self) -> None:
        self.tasks: dict[int, Task] = {}
        self.next_id = 1

    def list(self) -> list[Task]:
        return list(self.tasks.values())

    def create(self, data: TaskCreate) -> Task:
        task = Task(id=self.next_id, title=data.title, column=data.column)
        self.tasks[task.id] = task
        self.next_id += 1
        return task

    def complete(self, task_id: int) -> Task | None:
        task = self.tasks.get(task_id)
        if task is not None:
            task.done = True
            task.column = "done"
        return task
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

API_MAIN = _src('''
"""Notes API: REST-сервис на FastAPI (исходник для анализа, не исполняется интерпретатором)."""

from fastapi import FastAPI, HTTPException

from service.repository import NoteRepository
from service.schemas import Note, NoteIn

app = FastAPI(title="Notes API", version="1.0.0")
repo = NoteRepository()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/notes")
def list_notes(tag: str | None = None) -> list[Note]:
    return repo.list(tag)


@app.get("/notes/{note_id}")
def get_note(note_id: int) -> Note:
    note = repo.get(note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Заметка не найдена")
    return note


@app.post("/notes", status_code=201)
def create_note(data: NoteIn) -> Note:
    return repo.create(data)


@app.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: int) -> None:
    if not repo.delete(note_id):
        raise HTTPException(status_code=404, detail="Заметка не найдена")
''')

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

API_REPO = _src('''
"""Репозиторий заметок (в памяти; замените на БД при развёртывании)."""

from service.schemas import Note, NoteIn


class NoteRepository:
    def __init__(self) -> None:
        self._notes: dict[int, Note] = {}
        self._next = 1

    def list(self, tag: str | None = None) -> list[Note]:
        notes = list(self._notes.values())
        return [n for n in notes if tag in n.tags] if tag else notes

    def get(self, note_id: int) -> Note | None:
        return self._notes.get(note_id)

    def create(self, data: NoteIn) -> Note:
        note = Note(id=self._next, **data.model_dump())
        self._notes[note.id] = note
        self._next += 1
        return note

    def delete(self, note_id: int) -> bool:
        return self._notes.pop(note_id, None) is not None
''')


def _readme(title: str, body: str) -> str:
    return f"# {title}\n\n{body.strip()}\n"


TEMPLATES: dict[str, dict[str, Any]] = {
    "empty_python": {
        "name": "Пустой Python-проект", "kind": "python", "slug": "",
        "description": "Минимальный проект с main.py",
        "files": {"main.py": EMPTY_MAIN},
    },
    "python_calculator": {
        "name": "Python Calculator (простой)", "kind": "python", "slug": "",
        "description": "Однофайловый калькулятор: функции, словарь операций, обработка ошибок",
        "files": {"main.py": SIMPLE_CALC},
    },
    "algorithm": {
        "name": "Algorithm Explorer", "kind": "algorithm", "slug": "algo_lab",
        "description": "Сортировки и поиск с пошаговой записью состояний",
        "files": {"main.py": ALGO_MAIN, "algorithms/__init__.py": _src('"""Алгоритмы."""'),
                  "algorithms/sorting.py": ALGO_SORTING, "algorithms/search.py": ALGO_SEARCH},
    },
    "multi_file": {
        "name": "Multi-file Python App", "kind": "multi_file", "slug": "inventory_cli",
        "description": "Учёт склада: несколько модулей, классы, импорты",
        "files": {"main.py": INV_MAIN, "inventory/__init__.py": INV_INIT, "inventory/models.py": INV_MODELS,
                  "inventory/storage.py": INV_STORAGE, "inventory/report.py": INV_REPORT},
    },
    "ai_agent": {
        "name": "AI Code Assistant", "kind": "agent", "slug": "code_helper",
        "description": "Агент-помощник по коду на правилах + заготовка workflow с LLM-узлом",
        "files": {"main.py": HELPER_MAIN, "helper/__init__.py": HELPER_INIT, "helper/rules.py": HELPER_RULES,
                  "helper/agent.py": HELPER_AGENT, ".blockcode/workflows/code_helper.json": HELPER_WORKFLOW},
    },
    "web_app": {
        "name": "Application Builder: Task Board", "kind": "web", "slug": "task_board_app",
        "description": "Веб-приложение FastAPI + статическая страница (код анализируется, не исполняется)",
        "settings": {"execution": {"entry": "app/main.py"}},
        "files": {"app/__init__.py": _src('"""Приложение Task Board."""'), "app/main.py": WEB_MAIN,
                  "app/models.py": WEB_MODELS, "app/store.py": WEB_STORE, "static/index.html": WEB_INDEX,
                  "requirements.txt": "fastapi>=0.115\nuvicorn>=0.30\n",
                  "README.md": _readme("Task Board", "Запуск: `uvicorn app.main:app --reload`.")},
    },
    "api_service": {
        "name": "API Service: Notes", "kind": "api", "slug": "notes_api",
        "description": "REST API на FastAPI с Pydantic-схемами (код анализируется, не исполняется)",
        "settings": {"execution": {"entry": "service/main.py"}},
        "files": {"service/__init__.py": _src('"""Сервис заметок."""'), "service/main.py": API_MAIN,
                  "service/schemas.py": API_SCHEMAS, "service/repository.py": API_REPO,
                  "requirements.txt": "fastapi>=0.115\nuvicorn>=0.30\n",
                  "README.md": _readme("Notes API", "Запуск: `uvicorn service.main:app`.")},
    },
    "calc_engine": {
        "name": "Python Calculator", "kind": "demo", "slug": "calc_engine", "demo": True,
        "description": "Демо-проект: калькулятор выражений (токенизатор, парсер, вычислитель)",
        "settings": {"analysis": {"exclude": ["tests/**"]}},
        "files": {"main.py": CALC_MAIN, "calculator/__init__.py": CALC_INIT,
                  "calculator/tokenizer.py": CALC_TOKENIZER, "calculator/parser.py": CALC_PARSER,
                  "calculator/errors.py": CALC_ERRORS, "calculator/evaluator.py": CALC_EVALUATOR,
                  "calculator/ops.py": CALC_OPS, "tests/test_evaluator.py": CALC_TESTS,
                  "pyproject.toml": CALC_PYPROJECT},
    },
}


def get_template(template_id: str) -> dict[str, Any]:
    tpl = TEMPLATES.get(template_id)
    if tpl is None:
        raise ValidationFailed("Неизвестный шаблон проекта", code="unknown_template",
                               details={"template_id": template_id, "available": list(TEMPLATES)})
    return {"id": template_id, **tpl}


def list_templates() -> list[dict[str, Any]]:
    return [{"id": tid, "name": t["name"], "description": t["description"], "kind": t["kind"],
             "files": len(t["files"]), "demo": bool(t.get("demo"))} for tid, t in TEMPLATES.items()]
