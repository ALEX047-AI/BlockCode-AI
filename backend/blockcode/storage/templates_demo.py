"""Исходники демонстрационных проектов OPE-005 (Architecture Analysis, AI Agent Workflow, Database Application)
и переработанные исходники Web Application Builder / API Service / AI Code Assistant.

Все ``.py`` здесь исполняются ограниченным интерпретатором BlockCode (импорт только ``math``/``statistics``/
``random`` и модулей проекта, без ``with``/``async``/декораторов). FastAPI-файлы (``app/main.py``,
``service/main.py``) — исходники для анализа; их бизнес-логика вынесена в чистые модули, которые
исполняет ``main.py``.
"""

from __future__ import annotations

import json


def _src(text: str) -> str:
    return text.lstrip("\n").rstrip("\n") + "\n"


# ============================================================================ architecture (shop_arch)

ARCH_INIT = _src('''
"""Интернет-магазин: слоистая архитектура для Architecture Map."""
''')

ARCH_MODELS = _src('''
"""Доменный слой: товары, строки заказа и заказы (без зависимостей от других слоёв)."""


class Product:
    def __init__(self, sku, title, price):
        self.sku = sku
        self.title = title
        self.price = price


class OrderLine:
    def __init__(self, product, quantity):
        if quantity <= 0:
            raise ValueError("Количество должно быть больше нуля")
        self.product = product
        self.quantity = quantity

    def subtotal(self):
        return self.product.price * self.quantity


class Order:
    def __init__(self, order_id, customer):
        self.order_id = order_id
        self.customer = customer
        self.lines = []
        self.status = "new"

    def add_line(self, line):
        self.lines.append(line)

    def subtotal(self):
        return sum(line.subtotal() for line in self.lines)
''')

ARCH_REPOS = _src('''
"""Слой хранения: репозитории в памяти."""

from shop.domain.models import Product


class ProductRepository:
    def __init__(self):
        self.products = {}

    def add(self, product):
        self.products[product.sku] = product

    def get(self, sku):
        if sku not in self.products:
            raise KeyError("Товар не найден: " + sku)
        return self.products[sku]

    def seed(self):
        self.add(Product("BK-1", "Книга", 500.0))
        self.add(Product("PN-2", "Ручка", 40.0))
        self.add(Product("NB-3", "Блокнот", 120.0))


class OrderRepository:
    def __init__(self):
        self.orders = {}
        self.next_id = 1

    def next_order_id(self):
        order_id = "ORD-" + str(self.next_id)
        self.next_id += 1
        return order_id

    def save(self, order):
        self.orders[order.order_id] = order
        return order
''')

ARCH_PRICING = _src('''
"""Сервисный слой: правила цены (скидки и доставка)."""

FREE_DELIVERY_FROM = 1000.0
DELIVERY_PRICE = 250.0


class PricingService:
    def __init__(self, discount_percent):
        self.discount_percent = discount_percent

    def discount(self, subtotal):
        if subtotal >= 1000:
            return round(subtotal * self.discount_percent / 100, 2)
        return 0.0

    def delivery(self, subtotal):
        return 0.0 if subtotal >= FREE_DELIVERY_FROM else DELIVERY_PRICE

    def total(self, order):
        subtotal = order.subtotal()
        return round(subtotal - self.discount(subtotal) + self.delivery(subtotal), 2)
''')

ARCH_ORDERS = _src('''
"""Сервисный слой: оформление заказов (использует репозитории и правила цены)."""

from shop.domain.models import Order, OrderLine


class OrderService:
    def __init__(self, products, orders, pricing):
        self.products = products
        self.orders = orders
        self.pricing = pricing

    def place_order(self, customer, items):
        order = Order(self.orders.next_order_id(), customer)
        for sku, quantity in items:
            order.add_line(OrderLine(self.products.get(sku), quantity))
        order.status = "placed"
        self.orders.save(order)
        return order, self.pricing.total(order)
''')

ARCH_HANDLERS = _src('''
"""Слой API: обработчики запросов поверх OrderService (транспорт не важен для анализа)."""


def handle_create_order(service, payload):
    try:
        order, total = service.place_order(payload["customer"], payload["items"])
    except (KeyError, ValueError) as exc:
        return {"status": 422, "error": str(exc)}
    return {"status": 201, "order_id": order.order_id, "total": total, "lines": len(order.lines)}
''')

ARCH_MAIN = _src('''
"""Architecture Analysis: сборка слоёв и сценарий оформления заказов."""

from shop.api.handlers import handle_create_order
from shop.repositories import OrderRepository, ProductRepository
from shop.services.orders import OrderService
from shop.services.pricing import PricingService

REQUESTS = [
    {"customer": "Анна", "items": [("BK-1", 2), ("PN-2", 3)]},
    {"customer": "Борис", "items": [("NB-3", 1)]},
    {"customer": "Вера", "items": [("XX-9", 1)]},
    {"customer": "Глеб", "items": [("PN-2", 0)]},
]


def build_service():
    products = ProductRepository()
    products.seed()
    return OrderService(products, OrderRepository(), PricingService(10))


def main():
    service = build_service()
    for payload in REQUESTS:
        print(payload["customer"], "->", handle_create_order(service, payload))
    print("Заказов сохранено:", len(service.orders.orders))


main()
''')

# ============================================================================ agent_workflow (ticket_triage)

TRIAGE_RULES = _src('''
"""Правила разбора обращений: категория, приоритет и ответственная команда."""

CATEGORIES = {
    "billing": ["оплат", "счёт", "счет", "деньги", "возврат"],
    "bug": ["ошибк", "не работает", "падает", "сбой"],
    "access": ["пароль", "вход", "доступ", "логин"],
}
TEAMS = {"billing": "Финансы", "bug": "Разработка", "access": "Поддержка", "other": "Поддержка"}
URGENT_WORDS = ["срочно", "критично", "не могу работать"]


def classify(text):
    low = text.lower()
    for category, words in CATEGORIES.items():
        for word in words:
            if word in low:
                return category
    return "other"


def priority(text):
    low = text.lower()
    for word in URGENT_WORDS:
        if word in low:
            return "high"
    return "normal"


def triage(text):
    category = classify(text)
    return {"category": category, "priority": priority(text), "team": TEAMS[category]}
''')

TRIAGE_INIT = _src('''
"""Пакет разбора обращений."""
''')

TRIAGE_MAIN = _src('''
"""AI Agent Workflow: детерминированная часть агента разбора обращений (работает без AI)."""

from triage.rules import triage

TICKETS = [
    "Срочно! Не проходит оплата картой",
    "Приложение падает при открытии отчёта",
    "Забыл пароль от личного кабинета",
    "Подскажите график работы",
]


def main():
    for text in TICKETS:
        result = triage(text)
        print(result["category"], result["priority"], result["team"], "|", text)


main()
''')

# Restricted Code узла: тот же алгоритм, что в triage/rules.py (узел исполняется в песочнице без файлов проекта)
TRIAGE_NODE_CODE = _src('''
CATEGORIES = {"billing": ["оплат", "счёт", "счет", "деньги", "возврат"], "bug": ["ошибк", "не работает", "падает", "сбой"], "access": ["пароль", "вход", "доступ", "логин"]}
low = str(INPUT).lower()
category = "other"
for name, words in CATEGORIES.items():
    if category == "other":
        for word in words:
            if word in low:
                category = name
print(category)
''')


def _wf_node(nid: str, type_: str, x: float, title: str, y: float = 0, **config: object) -> dict[str, object]:
    return {"id": nid, "type": type_, "title": title, "config": config, "position": {"x": x, "y": y}}


def _wf_edge(src: str, dst: str, sp: str = "out", tp: str = "in") -> dict[str, str]:
    return {"id": f"e_{src}_{sp}_{dst}", "source": src, "source_port": sp, "target": dst, "target_port": tp}


TRIAGE_WORKFLOW = json.dumps({
    "id": "wf_ticket_triage", "name": "Ticket Triage (без AI)",
    "description": "Разбор обращения без AI: категория в песочнице, маршрутизация по категории, ответ по шаблону.",
    "version": 1,
    "nodes": [
        _wf_node("trigger", "Trigger", 0, "Обращение"),
        _wf_node("ticket", "Input", 200, "Текст", name="ticket", type="text"),
        _wf_node("classify", "Restricted Code", 400, "Категория", code=TRIAGE_NODE_CODE),
        _wf_node("route", "Router", 600, "По категории", routes=["billing", "bug", "access"]),
        _wf_node("billing", "Prompt", 800, "Финансы", y=-150,
                 template="Команда «Финансы»: {{ticket}}"),
        _wf_node("bug", "Prompt", 800, "Разработка", y=-50, template="Команда «Разработка»: {{ticket}}"),
        _wf_node("access", "Prompt", 800, "Поддержка (доступ)", y=50, template="Команда «Поддержка»: {{ticket}}"),
        _wf_node("other", "Prompt", 800, "Поддержка", y=150, template="Команда «Поддержка» (прочее): {{ticket}}"),
        _wf_node("out", "Output", 1000, "Назначение", name="assignment"),
    ],
    "edges": [
        _wf_edge("trigger", "ticket"), _wf_edge("ticket", "classify"), _wf_edge("classify", "route"),
        _wf_edge("route", "billing", "billing"), _wf_edge("route", "bug", "bug"),
        _wf_edge("route", "access", "access"), _wf_edge("route", "other", "default"),
        _wf_edge("billing", "out"), _wf_edge("bug", "out"), _wf_edge("access", "out"), _wf_edge("other", "out"),
    ],
    "permissions": {"tools": [], "api_hosts": [], "allow_llm": False, "allow_restricted_code": True},
    "limits": {"max_steps": 50, "timeout_s": 30, "max_llm_calls": 0},
}, ensure_ascii=False, indent=2) + "\n"

TRIAGE_AI_WORKFLOW = json.dumps({
    "id": "wf_ticket_reply_ai", "name": "Ticket Reply (AI)",
    "description": "Черновик ответа клиенту через LLM-узел. Без подключения AI запуск получает статус blocked.",
    "version": 1,
    "nodes": [
        _wf_node("trigger", "Trigger", 0, "Обращение"),
        _wf_node("ticket", "Input", 200, "Текст", name="ticket", type="text"),
        _wf_node("prompt", "Prompt", 400, "Промпт",
                 template="Составь короткий вежливый ответ клиенту на обращение:\n{{ticket}}"),
        _wf_node("llm", "LLM", 600, "Черновик ответа", system="Ты — сотрудник поддержки. Отвечай по-русски.",
                 max_tokens=200),
        _wf_node("approve", "Human Approval", 800, "Проверка оператором", message="Отправить черновик клиенту?"),
        _wf_node("out", "Output", 1000, "Ответ", name="reply"),
    ],
    "edges": [_wf_edge("trigger", "ticket"), _wf_edge("ticket", "prompt"), _wf_edge("prompt", "llm"),
              _wf_edge("llm", "approve"), _wf_edge("approve", "out", "approved")],
    "permissions": {"tools": [], "api_hosts": [], "allow_llm": True, "allow_restricted_code": False},
    "limits": {"max_steps": 20, "timeout_s": 60, "max_llm_calls": 1},
}, ensure_ascii=False, indent=2) + "\n"

# ============================================================================ ai_agent (code_helper) — workflow

HELPER_NODE_CODE = _src('''
source = str(INPUT)
lines = source.split("\\n")
long_lines = [n for n, line in enumerate(lines, start=1) if len(line) > 100]
todo = [n for n, line in enumerate(lines, start=1) if "TODO" in line]
print({"long_lines": long_lines, "todo": todo, "lines": len(lines)})
''')

HELPER_WORKFLOW = json.dumps({
    "id": "wf_code_helper", "name": "Code Helper",
    "description": "Правила (песочница) → пояснение LLM. Правила работают без AI; LLM-узел без подключения — blocked.",
    "version": 1,
    "nodes": [
        _wf_node("trigger", "Trigger", 0, "Запрос"),
        _wf_node("rules", "Restricted Code", 220, "Правила", code=HELPER_NODE_CODE),
        _wf_node("prompt", "Prompt", 440, "Промпт",
                 template="Объясни замечания к коду простыми словами: {{input}}"),
        _wf_node("llm", "LLM", 660, "Пояснение (AI)", system="Ты — наставник Python. Отвечай по-русски.",
                 max_tokens=200),
        _wf_node("out", "Output", 880, "Ответ", name="answer"),
    ],
    "edges": [_wf_edge("trigger", "rules"), _wf_edge("rules", "prompt"), _wf_edge("prompt", "llm"),
              _wf_edge("llm", "out")],
    "permissions": {"tools": [], "api_hosts": [], "allow_llm": True, "allow_restricted_code": True},
    "limits": {"max_steps": 20, "timeout_s": 30, "max_llm_calls": 1},
}, ensure_ascii=False, indent=2) + "\n"

# ============================================================================ database_app (library_db)

LIB_INIT = _src('''
"""Мини-СУБД в памяти: таблицы, первичные и внешние ключи, уникальность, каскадное удаление."""
''')

LIB_DB = _src('''
"""Таблицы с ограничениями целостности (та же модель данных, что в App Builder: authors ← books)."""


class IntegrityError(Exception):
    pass


class Table:
    def __init__(self, name, unique=None):
        self.name = name
        self.rows = {}
        self.next_id = 1
        self.unique = unique or []
        self.references = []

    def insert(self, values):
        for column in self.unique:
            for row in self.rows.values():
                if row[column] == values.get(column):
                    raise IntegrityError(self.name + "." + column + " должно быть уникальным")
        for column, target in self.references:
            if values.get(column) not in target.rows:
                raise IntegrityError(self.name + "." + column + ": нет записи в " + target.name)
        row = dict(values)
        row["id"] = self.next_id
        self.rows[self.next_id] = row
        self.next_id += 1
        return row

    def delete(self, row_id, database):
        if row_id not in self.rows:
            return False
        del self.rows[row_id]
        for table in database.tables.values():
            for column, target in table.references:
                if target is self:
                    for child_id in [k for k, r in table.rows.items() if r[column] == row_id]:
                        del table.rows[child_id]
        return True


class Database:
    def __init__(self):
        self.tables = {}

    def create_table(self, name, unique=None):
        table = Table(name, unique)
        self.tables[name] = table
        return table

    def foreign_key(self, table, column, target):
        self.tables[table].references.append((column, self.tables[target]))
''')

LIB_MAIN = _src('''
"""Database Application: библиотека (авторы и книги) с проверкой целостности."""

from library.db import Database, IntegrityError


def main():
    db = Database()
    authors = db.create_table("authors", unique=["name"])
    books = db.create_table("books")
    db.foreign_key("books", "author_id", "authors")
    tolstoy = authors.insert({"name": "Толстой"})
    chekhov = authors.insert({"name": "Чехов"})
    books.insert({"title": "Война и мир", "author_id": tolstoy["id"]})
    books.insert({"title": "Каштанка", "author_id": chekhov["id"]})
    for bad in [lambda: authors.insert({"name": "Толстой"}),
                lambda: books.insert({"title": "Без автора", "author_id": 99})]:
        try:
            bad()
        except IntegrityError as exc:
            print("Отклонено:", exc)
    print("Книг:", len(books.rows), "авторов:", len(authors.rows))
    authors.delete(chekhov["id"], db)
    print("После удаления автора Чехов — книг:", len(books.rows))
    print("Каталог:", [book["title"] for book in books.rows.values()])


main()
''')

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
    return [Task(**task) for task in store.list()]


@app.post("/api/tasks")
def create_task(data: TaskCreate) -> Task:
    try:
        return Task(**store.create(data.title, data.column))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@app.patch("/api/tasks/{task_id}/done")
def complete_task(task_id: int) -> Task:
    task = store.complete(task_id)
    if task is None:
        raise HTTPException(status_code=404, detail="Задача не найдена")
    return Task(**task)


app.mount("/", StaticFiles(directory="static", html=True), name="static")
''')

WEB_STORE = _src('''
"""Хранилище задач в памяти (чистый Python: исполняется и в песочнице BlockCode)."""


class TaskStore:
    def __init__(self):
        self.tasks = {}
        self.next_id = 1

    def list(self):
        return list(self.tasks.values())

    def create(self, title, column="todo"):
        title = title.strip()
        if not title:
            raise ValueError("Название задачи не должно быть пустым")
        task = {"id": self.next_id, "title": title, "column": column, "done": False}
        self.tasks[task["id"]] = task
        self.next_id += 1
        return task

    def complete(self, task_id):
        task = self.tasks.get(task_id)
        if task is not None:
            task["done"] = True
            task["column"] = "done"
        return task

    def delete(self, task_id):
        return self.tasks.pop(task_id, None) is not None
''')

WEB_SCENARIO = _src('''
"""Web Application Builder: сценарий логики Task Board без веб-сервера."""

from app.store import TaskStore


def main():
    store = TaskStore()
    first = store.create("  Сверстать главную  ")
    store.create("Подключить API")
    try:
        store.create("   ")
    except ValueError as exc:
        print("Ошибка:", exc)
    store.complete(first["id"])
    store.delete(2)
    for task in store.list():
        print(task["id"], task["title"], task["column"], task["done"])
    print("Задач:", len(store.list()))


main()
''')

# ============================================================================ api_service (notes_api)

API_MAIN = _src('''
"""Notes API: REST-сервис на FastAPI (исходник для анализа, не исполняется интерпретатором)."""

from fastapi import FastAPI, HTTPException

from service.repository import NoteRepository
from service.schemas import Note, NoteIn
from service.validation import validate_note

app = FastAPI(title="Notes API", version="1.0.0")
repo = NoteRepository()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/notes")
def list_notes(tag: str | None = None) -> list[Note]:
    return [Note(**note) for note in repo.list(tag)]


@app.get("/notes/{note_id}")
def get_note(note_id: int) -> Note:
    note = repo.get(note_id)
    if note is None:
        raise HTTPException(status_code=404, detail="Заметка не найдена")
    return Note(**note)


@app.post("/notes", status_code=201)
def create_note(data: NoteIn) -> Note:
    errors = validate_note(data.model_dump())
    if errors:
        raise HTTPException(status_code=422, detail=errors)
    return Note(**repo.create(data.model_dump()))


@app.delete("/notes/{note_id}", status_code=204)
def delete_note(note_id: int) -> None:
    if not repo.delete(note_id):
        raise HTTPException(status_code=404, detail="Заметка не найдена")
''')

API_VALIDATION = _src('''
"""Проверка данных заметки (чистый Python; используется API и сценарием main.py)."""

MAX_TITLE = 200
MAX_TAGS = 5


def validate_note(data):
    errors = []
    title = data.get("title")
    if not isinstance(title, str) or not title.strip():
        errors.append("title: обязательное поле")
    elif len(title) > MAX_TITLE:
        errors.append("title: длиннее " + str(MAX_TITLE) + " символов")
    tags = data.get("tags", [])
    if not isinstance(tags, list):
        errors.append("tags: ожидается список")
    else:
        if len(tags) > MAX_TAGS:
            errors.append("tags: не больше " + str(MAX_TAGS))
        for tag in tags:
            if not isinstance(tag, str) or not tag.isalnum():
                errors.append("tags: только буквы и цифры")
                break
    return errors
''')

API_REPO = _src('''
"""Репозиторий заметок в памяти (чистый Python; замените на БД при развёртывании)."""


class NoteRepository:
    def __init__(self):
        self._notes = {}
        self._next = 1

    def list(self, tag=None):
        notes = list(self._notes.values())
        return [n for n in notes if tag in n["tags"]] if tag else notes

    def get(self, note_id):
        return self._notes.get(note_id)

    def create(self, data):
        note = {"id": self._next, "title": data["title"].strip(), "body": data.get("body", ""),
                "tags": list(data.get("tags", []))}
        self._notes[note["id"]] = note
        self._next += 1
        return note

    def delete(self, note_id):
        return self._notes.pop(note_id, None) is not None
''')

API_SCENARIO = _src('''
"""API Service: сценарий проверки данных и репозитория без веб-сервера (ответы в виде HTTP-статусов)."""

from service.repository import NoteRepository
from service.validation import validate_note

REQUESTS = [
    {"title": "Купить хлеб", "tags": ["дом"]},
    {"title": "   ", "tags": []},
    {"title": "Отчёт", "tags": ["работа", "срочно!"]},
    {"title": "x" * 201},
    {"title": "Идея", "tags": "не список"},
]


def create(repo, data):
    errors = validate_note(data)
    if errors:
        return 422, errors
    return 201, repo.create(data)


def main():
    repo = NoteRepository()
    for data in REQUESTS:
        status, body = create(repo, data)
        print(status, body)
    print("Заметок с тегом дом:", len(repo.list("дом")))


main()
''')
