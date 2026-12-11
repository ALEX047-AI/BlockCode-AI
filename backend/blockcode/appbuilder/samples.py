"""Контрольные модели App Builder: четыре реальных приложения для сквозной проверки и демо-проектов.

* ``calculator`` — калькулятор с историей (модель ``calc_web`` из DEMO_DATA, см. ``demo.py``);
* ``todo`` — список задач: создание, отметка выполнения (PATCH), удаление;
* ``validated_api`` — API-сервис с проверкой данных (LogicSpec ``validate_*`` + Pydantic) → 422;
* ``library_db`` — приложение с базой данных: две связанные таблицы, внешний ключ, уникальность, каскад.

Модели используются тестом ``tests/test_appbuilder_apps.py`` (экспорт, установка в чистый venv, запуск,
HTTP-сценарии) и шаблонами демо-проектов (``storage/templates.py``, ключ ``app_sample``).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from .demo import demo_app_model
from .model import AppModel


def _ui(nid: str, type_: str, props: dict[str, Any] | None = None, children: list[Any] | None = None,
        **extra: Any) -> dict[str, Any]:
    return {"id": nid, "type": type_, "props": props or {}, "children": children or [], **extra}


def _call(route_id: str, target: str, fmt: str | None = None) -> dict[str, Any]:
    ev: dict[str, Any] = {"action": "call_api", "route_id": route_id, "target": target}
    if fmt:
        ev["format"] = fmt
    return {"on_click": ev}


# ------------------------------------------------------------------------------------------------ todo

def todo_app_model() -> AppModel:
    columns = [{"field": "id", "label": "id"}, {"field": "title", "label": "Задача"},
               {"field": "done", "label": "Готово"}, {"field": "created_at", "label": "Создана"}]
    return AppModel.model_validate({
        "version": 1,
        "name": "todo_app",
        "ui": {"pages": [{
            "id": "tasks", "name": "Задачи", "route": "/",
            "root": _ui("TodoScreen", "Container", {}, [
                _ui("TodoHeader", "Heading", {"text": "Список задач", "level": 1}),
                _ui("TodoError", "Text", {"role": "error"}),
                _ui("NewTaskForm", "Form", {}, [
                    _ui("NewTitle", "Input", {"name": "title", "label": "Новая задача",
                                              "placeholder": "Купить молоко"}),
                    _ui("AddTask", "Button", {"text": "Добавить"}, events=_call("tasks_create", "LastResult",
                                                                                "Добавлено: {title} ({id})")),
                ]),
                _ui("MarkForm", "Form", {}, [
                    _ui("MarkId", "Input", {"name": "id", "label": "id задачи"}),
                    _ui("MarkDone", "Checkbox", {"name": "done", "label": "Выполнена", "checked": True}),
                    _ui("MarkTask", "Button", {"text": "Отметить"},
                        events=_call("tasks_update", "LastResult", "Задача {title}: готово = {done}")),
                ]),
                _ui("DeleteForm", "Form", {}, [
                    _ui("DeleteId", "Input", {"name": "id", "label": "id задачи"}),
                    _ui("DeleteTask", "Button", {"text": "Удалить", "variant": "secondary"},
                        events=_call("tasks_delete", "LastResult", "Удалено: {id}")),
                ]),
                _ui("LastResult", "Text", {"text": ""}),
                _ui("ListCard", "Card", {"title": "Все задачи"}, [
                    _ui("RefreshTasks", "Button", {"text": "Обновить список", "variant": "secondary"},
                        events=_call("tasks_list", "TasksTable")),
                    _ui("TasksTable", "Table", {"columns": columns}),
                ]),
            ], style={"max_width": "760px"}),
        }]},
        "backend": {"services": [{
            "id": "task_service", "name": "TaskService", "functions": [{
                "id": "create", "name": "create_task", "returns": "Task",
                "description": "Проверяет название и создаёт задачу.",
                "params": [{"name": "title", "type": "text"}],
                "logic": {"steps": [
                    {"op": "validate_non_empty", "param": "title", "message": "Введите название задачи"},
                    {"op": "validate_max_length", "param": "title", "max": 200},
                    {"op": "insert", "entity": "tasks", "into": "task", "values": {"title": "$title"}},
                    {"op": "return", "value": "$task"},
                ]},
            }],
        }]},
        "api": {"routes": [
            {"id": "tasks_list", "method": "GET", "path": "/api/tasks", "summary": "Список задач",
             "params": [{"name": "done", "location": "query", "type": "bool", "required": False}],
             "handler": {"kind": "crud", "entity": "tasks", "op": "list"}},
            {"id": "tasks_create", "method": "POST", "path": "/api/tasks", "summary": "Создать задачу",
             "response_model": "Task",
             "errors": [{"status": 422, "description": "Пустое или слишком длинное название"}],
             "handler": {"kind": "service", "service_id": "task_service", "function_id": "create"}},
            {"id": "tasks_get", "method": "GET", "path": "/api/tasks/{id}", "summary": "Задача по id",
             "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Задача не найдена"}],
             "handler": {"kind": "crud", "entity": "tasks", "op": "get"}},
            {"id": "tasks_update", "method": "PATCH", "path": "/api/tasks/{id}",
             "summary": "Изменить задачу (частично)", "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Задача не найдена"}],
             "handler": {"kind": "crud", "entity": "tasks", "op": "update"}},
            {"id": "tasks_delete", "method": "DELETE", "path": "/api/tasks/{id}", "summary": "Удалить задачу",
             "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Задача не найдена"}],
             "handler": {"kind": "crud", "entity": "tasks", "op": "delete"}},
        ]},
        "db": {"entities": [
            {"id": "tasks", "name": "Task", "table": "tasks", "fields": [
                {"name": "id", "type": "uuid", "primary_key": True},
                {"name": "title", "type": "text"},
                {"name": "done", "type": "bool", "default": False},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
        ]},
    })


# ------------------------------------------------------------------------------------ validated_api

def validated_api_model() -> AppModel:
    return AppModel.model_validate({
        "version": 1,
        "name": "contacts_api",
        "ui": {"pages": [{
            "id": "register", "name": "Регистрация", "route": "/",
            "root": _ui("RegisterScreen", "Container", {}, [
                _ui("RegisterHeader", "Heading", {"text": "Регистрация участника", "level": 1}),
                _ui("RegisterError", "Text", {"role": "error"}),
                _ui("RegisterForm", "Form", {}, [
                    _ui("NameInput", "Input", {"name": "name", "label": "Имя", "required": True}),
                    _ui("EmailInput", "Input", {"name": "email", "label": "E-mail", "input_type": "email"}),
                    _ui("AgeInput", "Input", {"name": "age", "label": "Возраст", "input_type": "number"}),
                    _ui("RegisterButton", "Button", {"text": "Зарегистрировать"},
                        events=_call("contacts_create", "RegisterResult", "Зарегистрирован: {name} <{email}>")),
                ]),
                _ui("RegisterResult", "Text", {"text": ""}),
                _ui("BmiForm", "Form", {}, [
                    _ui("WeightInput", "Input", {"name": "weight_kg", "label": "Вес, кг", "input_type": "number"}),
                    _ui("HeightInput", "Input", {"name": "height_m", "label": "Рост, м", "input_type": "number"}),
                    _ui("BmiButton", "Button", {"text": "Индекс массы тела"},
                        events=_call("bmi", "BmiResult", "ИМТ {bmi}: {category}")),
                ]),
                _ui("BmiResult", "Text", {"text": ""}),
                _ui("ContactsTable", "Table", {"columns": ["name", "email", "age"]}),
                _ui("LoadContacts", "Button", {"text": "Показать участников", "variant": "secondary"},
                    events=_call("contacts_list", "ContactsTable")),
            ]),
        }]},
        "backend": {"services": [{
            "id": "contacts", "name": "ContactService", "functions": [
                {"id": "register", "name": "register", "returns": "Contact",
                 "description": "Проверяет имя, e-mail и возраст и сохраняет участника.",
                 "params": [{"name": "name", "type": "text"}, {"name": "email", "type": "text"},
                            {"name": "age", "type": "int"}],
                 "logic": {"steps": [
                     {"op": "validate_non_empty", "param": "name", "message": "Укажите имя"},
                     {"op": "validate_max_length", "param": "name", "max": 100},
                     {"op": "validate_non_empty", "param": "email", "message": "Укажите e-mail"},
                     {"op": "validate_max_length", "param": "email", "max": 254},
                     {"op": "validate_pattern", "param": "email", "pattern": r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}",
                      "message": "Некорректный e-mail"},
                     {"op": "validate_range", "param": "age", "min": 0, "max": 150},
                     {"op": "insert", "entity": "contacts", "into": "contact",
                      "values": {"name": "$name", "email": "$email", "age": "$age"}},
                     {"op": "return", "value": "$contact"},
                 ]}},
                {"id": "bmi", "name": "bmi", "returns": "json",
                 "description": "Индекс массы тела с проверкой диапазонов.",
                 "params": [{"name": "weight_kg", "type": "float"}, {"name": "height_m", "type": "float"}],
                 "logic": {"steps": [
                     {"op": "validate_range", "param": "weight_kg", "min": 1, "max": 500},
                     {"op": "validate_range", "param": "height_m", "min": 0.5, "max": 3},
                     {"op": "return_expression",
                      "expression": "{'bmi': round(weight_kg / (height_m * height_m), 1), 'category': "
                                    "'недостаточный вес' if weight_kg / (height_m * height_m) < 18.5 else "
                                    "('норма' if weight_kg / (height_m * height_m) < 25 else 'избыточный вес')}"},
                 ]}},
            ],
        }]},
        "api": {"routes": [
            {"id": "contacts_create", "method": "POST", "path": "/api/contacts", "summary": "Зарегистрировать",
             "response_model": "Contact",
             "errors": [{"status": 409, "description": "E-mail уже зарегистрирован"},
                        {"status": 422, "description": "Данные не прошли проверку"}],
             "handler": {"kind": "service", "service_id": "contacts", "function_id": "register"}},
            {"id": "contacts_list", "method": "GET", "path": "/api/contacts", "summary": "Участники",
             "handler": {"kind": "crud", "entity": "contacts", "op": "list"}},
            {"id": "contacts_get", "method": "GET", "path": "/api/contacts/{id}", "summary": "Участник по id",
             "params": [{"name": "id", "location": "path", "type": "int"}],
             "errors": [{"status": 404, "description": "Не найден"}],
             "handler": {"kind": "crud", "entity": "contacts", "op": "get"}},
            {"id": "bmi", "method": "POST", "path": "/api/bmi", "summary": "Индекс массы тела",
             "errors": [{"status": 422, "description": "Значения вне допустимого диапазона"}],
             "handler": {"kind": "service", "service_id": "contacts", "function_id": "bmi"}},
        ]},
        "db": {"entities": [
            {"id": "contacts", "name": "Contact", "table": "contacts", "fields": [
                {"name": "id", "type": "int", "primary_key": True},
                {"name": "name", "type": "text"},
                {"name": "email", "type": "text", "unique": True},
                {"name": "age", "type": "int"},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
        ]},
    })


# ---------------------------------------------------------------------------------------- library_db

def library_db_model() -> AppModel:
    return AppModel.model_validate({
        "version": 1,
        "name": "library_db",
        "ui": {"pages": [
            {"id": "books", "name": "Книги", "route": "/",
             "root": _ui("BooksScreen", "Container", {}, [
                 _ui("MainNav", "Navigation", {}),
                 _ui("BooksHeader", "Heading", {"text": "Книги", "level": 1}),
                 _ui("BooksError", "Text", {"role": "error"}),
                 _ui("BookForm", "Form", {}, [
                     _ui("BookTitle", "Input", {"name": "title", "label": "Название"}),
                     _ui("BookAuthor", "Input", {"name": "author_id", "label": "id автора", "input_type": "number"}),
                     _ui("BookYear", "Input", {"name": "year", "label": "Год", "input_type": "number"}),
                     _ui("AddBook", "Button", {"text": "Добавить книгу"},
                         events=_call("books_create", "BookResult", "Книга «{title}» сохранена")),
                 ]),
                 _ui("BookResult", "Text", {"text": ""}),
                 _ui("BooksTable", "Table", {"columns": ["id", "title", "author_id", "year", "available"]}),
                 _ui("LoadBooks", "Button", {"text": "Обновить", "variant": "secondary"},
                     events=_call("books_list", "BooksTable")),
             ])},
            {"id": "authors", "name": "Авторы", "route": "/authors",
             "root": _ui("AuthorsScreen", "Container", {}, [
                 _ui("AuthorsNav", "Navigation", {}),
                 _ui("AuthorsHeader", "Heading", {"text": "Авторы", "level": 1}),
                 _ui("AuthorsError", "Text", {"role": "error"}),
                 _ui("AuthorForm", "Form", {}, [
                     _ui("AuthorName", "Input", {"name": "name", "label": "Имя автора"}),
                     _ui("AddAuthor", "Button", {"text": "Добавить автора"},
                         events=_call("authors_create", "AuthorResult", "Автор {name}: id {id}")),
                 ]),
                 _ui("AuthorResult", "Text", {"text": ""}),
                 _ui("AuthorsTable", "Table", {"columns": ["id", "name", "created_at"]}),
                 _ui("LoadAuthors", "Button", {"text": "Обновить", "variant": "secondary"},
                     events=_call("authors_list", "AuthorsTable")),
             ])},
        ]},
        "backend": {"services": [{
            "id": "stats", "name": "LibraryStats", "functions": [{
                "id": "summary", "name": "summary", "description": "Число авторов и книг.",
                "logic": {"steps": [
                    {"op": "list", "entity": "authors", "into": "authors", "limit": 1000},
                    {"op": "list", "entity": "books", "into": "books", "limit": 1000},
                    {"op": "db_health", "into": "db_ok"},
                    {"op": "return_expression",
                     "expression": "{'authors': len(authors), 'books': len(books), 'db': db_ok}"},
                ]},
            }],
        }]},
        "api": {"routes": [
            {"id": "authors_list", "method": "GET", "path": "/api/authors", "summary": "Авторы",
             "handler": {"kind": "crud", "entity": "authors", "op": "list"}},
            {"id": "authors_create", "method": "POST", "path": "/api/authors", "summary": "Добавить автора",
             "errors": [{"status": 409, "description": "Автор с таким именем уже есть"}],
             "handler": {"kind": "crud", "entity": "authors", "op": "create"}},
            {"id": "authors_get", "method": "GET", "path": "/api/authors/{id}", "summary": "Автор",
             "params": [{"name": "id", "location": "path", "type": "int"}],
             "errors": [{"status": 404, "description": "Не найден"}],
             "handler": {"kind": "crud", "entity": "authors", "op": "get"}},
            {"id": "authors_delete", "method": "DELETE", "path": "/api/authors/{id}",
             "summary": "Удалить автора (книги удаляются каскадно)",
             "params": [{"name": "id", "location": "path", "type": "int"}],
             "errors": [{"status": 404, "description": "Не найден"}],
             "handler": {"kind": "crud", "entity": "authors", "op": "delete"}},
            {"id": "books_list", "method": "GET", "path": "/api/books", "summary": "Книги",
             "params": [{"name": "author_id", "location": "query", "type": "int", "required": False}],
             "handler": {"kind": "crud", "entity": "books", "op": "list"}},
            {"id": "books_create", "method": "POST", "path": "/api/books", "summary": "Добавить книгу",
             "errors": [{"status": 409, "description": "Автор не существует"}],
             "handler": {"kind": "crud", "entity": "books", "op": "create"}},
            {"id": "books_get", "method": "GET", "path": "/api/books/{id}", "summary": "Книга",
             "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Не найдена"}],
             "handler": {"kind": "crud", "entity": "books", "op": "get"}},
            {"id": "books_update", "method": "PATCH", "path": "/api/books/{id}", "summary": "Изменить книгу",
             "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Не найдена"}],
             "handler": {"kind": "crud", "entity": "books", "op": "update"}},
            {"id": "books_delete", "method": "DELETE", "path": "/api/books/{id}", "summary": "Удалить книгу",
             "params": [{"name": "id", "location": "path", "type": "uuid"}],
             "errors": [{"status": 404, "description": "Не найдена"}],
             "handler": {"kind": "crud", "entity": "books", "op": "delete"}},
            {"id": "stats", "method": "GET", "path": "/api/stats", "summary": "Сводка",
             "handler": {"kind": "service", "service_id": "stats", "function_id": "summary"}},
        ]},
        "db": {"entities": [
            {"id": "authors", "name": "Author", "table": "authors", "fields": [
                {"name": "id", "type": "int", "primary_key": True},
                {"name": "name", "type": "text", "unique": True},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
            {"id": "books", "name": "Book", "table": "books", "fields": [
                {"name": "id", "type": "uuid", "primary_key": True},
                {"name": "title", "type": "text"},
                {"name": "author_id", "type": "int", "foreign_key": {"entity": "authors", "field": "id"}},
                {"name": "year", "type": "int", "nullable": True},
                {"name": "available", "type": "bool", "default": True},
                {"name": "created_at", "type": "datetime", "default": "now"}]},
        ]},
    })


SAMPLE_APPS: dict[str, Callable[[], AppModel]] = {
    "calculator": demo_app_model,
    "todo": todo_app_model,
    "validated_api": validated_api_model,
    "library_db": library_db_model,
}


def sample_app(sample_id: str) -> AppModel:
    factory = SAMPLE_APPS.get(sample_id)
    if factory is None:
        raise KeyError(sample_id)
    return factory()
