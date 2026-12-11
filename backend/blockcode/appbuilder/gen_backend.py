"""Генераторы backend-части приложения: schema.sql, database.py, models.py, services.py, main.py."""

from __future__ import annotations

import re
from typing import Any

from .logic import function_body
from .model import AppModel, Entity, EntityField, Handler, Route, RouteParam, path_params

HEADER = "# Сгенерировано BlockCode App Builder. Изменения в этом файле будут перезаписаны при повторной генерации.\n"

SQL_TYPES = {"uuid": "TEXT", "int": "INTEGER", "float": "REAL", "text": "TEXT", "bool": "INTEGER",
             "datetime": "TEXT"}
PY_TYPES = {"uuid": "str", "int": "int", "float": "float", "text": "str", "bool": "bool", "datetime": "str",
            "json": "Any"}


def camel(name: str) -> str:
    return "".join(p[:1].upper() + p[1:] for p in re.split(r"[_\-\s]+", name) if p)


def effective_routes(model: AppModel) -> list[Route]:
    """Маршруты модели + неявный GET /api/health, если модель его не описывает."""
    routes = list(model.api.routes)
    if not any(r.method == "GET" and r.path == "/api/health" for r in routes):
        routes.append(Route(id="health", method="GET", path="/api/health", summary="Проверка состояния",
                            handler=Handler(kind="service", service_id="__health__", function_id="__health__")))
    return routes


def is_builtin_health(route: Route) -> bool:
    return route.handler.kind == "service" and route.handler.service_id == "__health__"


def auto_fields(ent: Entity) -> list[str]:
    """Поля, заполняемые автоматически: uuid/int PK и datetime с default "now"."""
    out = []
    for f in ent.fields:
        if f.primary_key and f.type in ("uuid", "int"):
            out.append(f.name)
        elif f.type == "datetime" and f.default == "now":
            out.append(f.name)
    return out


def _sql_literal(value: Any) -> str:
    if isinstance(value, bool):
        return "1" if value else "0"
    if isinstance(value, int | float):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


def _entity_order(model: AppModel) -> list[Entity]:
    done: list[Entity] = []
    pending = list(model.db.entities)
    while pending:
        progressed = False
        for ent in list(pending):
            deps = {f.foreign_key.entity for f in ent.fields if f.foreign_key and f.foreign_key.entity != ent.id}
            if deps <= {d.id for d in done}:
                done.append(ent)
                pending.remove(ent)
                progressed = True
        if not progressed:  # циклические FK: SQLite разрешает ссылки вперёд
            done.extend(pending)
            break
    return done


def gen_schema_sql(model: AppModel) -> str:
    out = ["-- Сгенерировано BlockCode App Builder: схема SQLite приложения «" + model.name.replace("\n", " ")
           + "».", "PRAGMA foreign_keys = ON;", ""]
    for ent in _entity_order(model):
        cols: list[str] = []
        for f in ent.fields:
            col = f'    "{f.name}" {SQL_TYPES[f.type]}'
            if f.primary_key:
                col += " PRIMARY KEY" + (" AUTOINCREMENT" if f.type == "int" else "") + " NOT NULL"
            else:
                if not f.nullable:
                    col += " NOT NULL"
                if f.unique:
                    col += " UNIQUE"
                if f.default is not None and not (f.type == "datetime" and f.default == "now"):
                    col += " DEFAULT " + _sql_literal(f.default)
            if f.type == "bool":
                col += f' CHECK ("{f.name}" IN (0, 1))'
            cols.append(col)
        for f in ent.fields:
            if f.foreign_key:
                target = model.entity(f.foreign_key.entity)
                if target is not None:
                    on_delete = "SET NULL" if f.nullable else "CASCADE"
                    cols.append(f'    FOREIGN KEY ("{f.name}") REFERENCES "{target.table}" ("{f.foreign_key.field}")'
                                f" ON DELETE {on_delete}")
        out.append(f'CREATE TABLE IF NOT EXISTS "{ent.table}" (\n' + ",\n".join(cols) + "\n);")
        for f in ent.fields:
            if f.foreign_key:
                out.append(f'CREATE INDEX IF NOT EXISTS "ix_{ent.table}_{f.name}" ON "{ent.table}" ("{f.name}");')
        out.append("")
    return "\n".join(out)


DATABASE_TEMPLATE = '''"""Доступ к SQLite для сгенерированного приложения.

Имена таблиц и колонок берутся только из TABLES (описание модели), значения передаются параметрами.
Путь к БД: переменная окружения APP_DB_PATH или backend/app.db.
"""

from __future__ import annotations

import os
import sqlite3
import uuid
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
SCHEMA_PATH = BASE_DIR / "schema.sql"

TABLES: dict[str, dict[str, Any]] = __TABLES__


def db_path() -> str:
    return os.environ.get("APP_DB_PATH") or str(BASE_DIR / "app.db")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(db_path(), timeout=5)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db() -> None:
    with closing(connect()) as conn:
        conn.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        conn.commit()


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def new_uuid() -> str:
    return str(uuid.uuid4())


def health() -> bool:
    try:
        with closing(connect()) as conn:
            conn.execute("SELECT 1").fetchone()
        return True
    except sqlite3.Error:
        return False


def _spec(table: str) -> dict[str, Any]:
    if table not in TABLES:
        raise KeyError(f"Неизвестная таблица {table}")
    return TABLES[table]


def _out(table: str, row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    data = dict(row)
    for col, ctype in _spec(table)["columns"].items():
        if ctype == "bool" and data.get(col) is not None:
            data[col] = bool(data[col])
    return data


def _prepare(table: str, values: dict[str, Any], *, creating: bool) -> dict[str, Any]:
    spec = _spec(table)
    cols = spec["columns"]
    data: dict[str, Any] = {}
    for key, value in values.items():
        if key not in cols:
            raise KeyError(f"Неизвестное поле {key}")
        data[key] = int(value) if cols[key] == "bool" and value is not None else value
    if creating:
        if spec["pk_type"] == "uuid" and not data.get(spec["pk"]):
            data[spec["pk"]] = new_uuid()
        for col in spec["auto_now"]:
            if not data.get(col):
                data[col] = now()
    else:
        data.pop(spec["pk"], None)
        for col in spec["auto_now"]:
            data.pop(col, None)
    return data


def insert(table: str, values: dict[str, Any]) -> dict[str, Any]:
    spec = _spec(table)
    data = _prepare(table, values, creating=True)
    cols = list(data)
    sql = (f'INSERT INTO "{table}" (' + ", ".join(f'"{c}"' for c in cols) + ") VALUES ("
           + ", ".join("?" for _ in cols) + ")")
    with closing(connect()) as conn:
        cur = conn.execute(sql, [data[c] for c in cols])
        conn.commit()
        key = data.get(spec["pk"], cur.lastrowid)
    row = get_row(table, key)
    assert row is not None
    return row


def list_rows(table: str, *, order_by: str | None = None, desc: bool = False, limit: int = 100, offset: int = 0,
              filters: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    spec = _spec(table)
    order = order_by or spec["order_by"]
    if order not in spec["columns"]:
        raise KeyError(f"Неизвестное поле {order}")
    where, args = [], []
    for key, value in (filters or {}).items():
        if key not in spec["columns"]:
            raise KeyError(f"Неизвестное поле {key}")
        where.append(f'"{key}" = ?')
        args.append(value)
    sql = f'SELECT * FROM "{table}"' + (" WHERE " + " AND ".join(where) if where else "")
    sql += f' ORDER BY "{order}" ' + ("DESC" if desc or (order_by is None and spec["order_desc"]) else "ASC")
    sql += " LIMIT ? OFFSET ?"
    with closing(connect()) as conn:
        rows = conn.execute(sql, [*args, int(limit), int(offset)]).fetchall()
    return [r for r in (_out(table, row) for row in rows) if r is not None]


def get_row(table: str, key: Any) -> dict[str, Any] | None:
    spec = _spec(table)
    with closing(connect()) as conn:
        row = conn.execute(f'SELECT * FROM "{table}" WHERE "{spec["pk"]}" = ?', (key,)).fetchone()
    return _out(table, row)


def update_row(table: str, key: Any, values: dict[str, Any]) -> dict[str, Any] | None:
    spec = _spec(table)
    data = _prepare(table, values, creating=False)
    if data:
        sql = (f'UPDATE "{table}" SET ' + ", ".join(f'"{c}" = ?' for c in data)
               + f' WHERE "{spec["pk"]}" = ?')
        with closing(connect()) as conn:
            cur = conn.execute(sql, [*data.values(), key])
            conn.commit()
            if cur.rowcount == 0:
                return None
    return get_row(table, key)


def delete_row(table: str, key: Any) -> bool:
    spec = _spec(table)
    with closing(connect()) as conn:
        cur = conn.execute(f'DELETE FROM "{table}" WHERE "{spec["pk"]}" = ?', (key,))
        conn.commit()
        return cur.rowcount > 0
'''


def gen_database_py(model: AppModel) -> str:
    tables: dict[str, Any] = {}
    for ent in model.db.entities:
        pk = ent.pk
        assert pk is not None
        has_created = ent.field("created_at") is not None
        tables[ent.table] = {"pk": pk.name, "pk_type": pk.type,
                             "columns": {f.name: f.type for f in ent.fields},
                             "auto_now": [f.name for f in ent.fields if f.type == "datetime" and f.default == "now"],
                             "order_by": "created_at" if has_created else pk.name, "order_desc": has_created}
    body = DATABASE_TEMPLATE.replace("__TABLES__", _pyrepr(tables))
    return HEADER + body


def _pyrepr(value: Any, indent: int = 0) -> str:
    """Читаемый repr словаря для вставки в код."""
    pad = "    " * (indent + 1)
    if isinstance(value, dict) and value:
        items = [f"{pad}{k!r}: {_pyrepr(v, indent + 1)}," for k, v in value.items()]
        return "{\n" + "\n".join(items) + "\n" + "    " * indent + "}"
    return repr(value)


def _field_annotation(f: EntityField, *, optional: bool) -> str:
    t = PY_TYPES[f.type]
    if f.nullable or optional:
        return f"{t} | None = " + (repr(f.default) if f.default is not None and f.default != "now" else "None")
    if f.default is not None and not (f.type == "datetime" and f.default == "now"):
        return f"{t} = {f.default!r}"
    return t


def request_model_name(route: Route) -> str:
    return camel(route.id) + "Request"


def service_body_params(route: Route, model: AppModel) -> list[tuple[str, str]]:
    fn = model.function(route.handler.service_id or "", route.handler.function_id or "")
    if fn is None:
        return []
    in_route = {p.name for p in route.params}
    return [(p.name, p.type) for p in fn.params if p.name not in in_route]


def patched_entities(model: AppModel) -> set[str]:
    """Сущности, у которых есть маршрут PATCH с операцией update (для них генерируется модель {Name}Update)."""
    return {r.handler.entity for r in model.api.routes
            if r.handler.kind == "crud" and r.handler.op == "update" and r.method == "PATCH" and r.handler.entity}


def required_update_fields(ent: Entity) -> list[str]:
    """Поля, которым PATCH не может присвоить null (не nullable и не автоматические)."""
    auto = set(auto_fields(ent))
    return [f.name for f in ent.fields if not f.nullable and f.name not in auto]


def gen_models_py(model: AppModel) -> str:
    out = [HEADER + '"""Pydantic-модели приложения (из модели данных и маршрутов API)."""', "",
           "from __future__ import annotations", "", "from typing import Any", "",
           "from pydantic import BaseModel, ConfigDict", "", ""]
    for ent in model.db.entities:
        auto = set(auto_fields(ent))
        out.append(f"class {ent.name}(BaseModel):")
        out.append(f'    """Запись таблицы {ent.table}."""')
        out.append("")
        for f in ent.fields:
            out.append(f"    {f.name}: {_field_annotation(f, optional=False if f.primary_key else f.nullable)}")
        out += ["", ""]
        out.append(f"class {ent.name}Create(BaseModel):")
        out.append(f'    """Тело создания/изменения {ent.name} (автоматические поля не передаются)."""')
        out.append("")
        out.append('    model_config = ConfigDict(extra="forbid")')
        out.append("")
        for f in ent.fields:
            if f.name in auto:
                continue
            out.append(f"    {f.name}: {_field_annotation(f, optional=f.nullable)}")
        out += ["", ""]
        if ent.id in patched_entities(model):
            out.append(f"class {ent.name}Update(BaseModel):")
            out.append(f'    """Частичное изменение {ent.name} (PATCH): передаются только изменяемые поля."""')
            out.append("")
            out.append('    model_config = ConfigDict(extra="forbid")')
            out.append("")
            for f in ent.fields:
                if f.name in auto:
                    continue
                out.append(f"    {f.name}: {PY_TYPES[f.type]} | None = None")
            out += ["", ""]
    for r in model.api.routes:
        if r.handler.kind != "service":
            continue
        params = service_body_params(r, model)
        if not params or r.method == "GET":
            continue
        out.append(f"class {request_model_name(r)}(BaseModel):")
        out.append(f'    """Тело запроса {r.method} {r.path}."""')
        out.append("")
        out.append('    model_config = ConfigDict(extra="forbid")')
        out.append("")
        for name, ptype in params:
            out.append(f"    {name}: {PY_TYPES[ptype]}")
        out += ["", ""]
    while out and out[-1] == "":
        out.pop()
    return "\n".join(out) + "\n"


SAFE_ARITH = '''

class ServiceError(Exception):
    """Ошибка бизнес-логики с HTTP-статусом."""

    def __init__(self, status: int, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.message = message


class ArithError(ValueError):
    pass


_BIN = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul, ast.Div: operator.truediv,
        ast.FloorDiv: operator.floordiv, ast.Mod: operator.mod, ast.Pow: operator.pow}
_UN = {ast.USub: operator.neg, ast.UAdd: operator.pos}


def safe_arith(expression: str) -> float:
    """Безопасное вычисление арифметического выражения (без eval): числа, + - * / // % ** и скобки."""
    text = expression.strip().replace("^", "**").replace("×", "*").replace("÷", "/")
    if not text or len(text) > 500:
        raise ArithError("Выражение пустое или слишком длинное")
    try:
        tree = ast.parse(text, mode="eval")
    except SyntaxError as exc:
        raise ArithError(f"Синтаксическая ошибка: {exc.msg}") from exc

    def ev(node: ast.AST) -> float:
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)) \\
                and not isinstance(node.value, bool):
            return node.value
        if isinstance(node, ast.BinOp) and type(node.op) in _BIN:
            left, right = ev(node.left), ev(node.right)
            if isinstance(node.op, ast.Pow) and (abs(right) > 1000 or abs(left) > 1e6):
                raise ArithError("Слишком большая степень")
            try:
                return _BIN[type(node.op)](left, right)
            except ZeroDivisionError as exc:
                raise ArithError("Деление на ноль") from exc
            except OverflowError as exc:
                raise ArithError("Слишком большое число") from exc
        if isinstance(node, ast.UnaryOp) and type(node.op) in _UN:
            return _UN[type(node.op)](ev(node.operand))
        raise ArithError(f"Недопустимая конструкция: {type(node).__name__}")

    result = ev(tree)
    try:
        finite = not isinstance(result, complex) and math.isfinite(float(result))
    except OverflowError:
        finite = False
    if not finite:
        raise ArithError("Результат не является конечным числом")
    return float(result)
'''


def gen_services_py(model: AppModel) -> str:
    out = [HEADER + '"""Сервисы бизнес-логики (Backend Designer, LogicSpec)."""', "",
           "from __future__ import annotations", "", "import ast", "import math", "import operator", "import re",
           "from typing import Any", "", "import database as db",
           "from database import new_uuid as _uuid", "from database import now as _now",
           SAFE_ARITH.rstrip("\n"), ""]
    for svc in model.backend.services:
        out += ["", f"class {svc.name}:", f'    """Сервис {svc.name} (id {svc.id})."""', ""]
        for fn in svc.functions:
            params = ", ".join(f"{p.name}: {PY_TYPES.get(p.type, 'Any')}" for p in fn.params)
            out.append("    @staticmethod")
            out.append(f"    def {fn.name}({params}) -> Any:")
            doc = (fn.description or fn.name).replace('"""', "'''").replace("\\", "\\\\").replace("\n", " ")
            out.append(f'        """{doc}"""')
            for line in function_body(fn, model):
                out.append("        " + line)
            out.append("")
    # не трогаем объявленные, но неиспользуемые импорты
    out += ["", "__all__ = [" + ", ".join(repr(s.name) for s in model.backend.services)
            + (", " if model.backend.services else "") + "'ServiceError', 'safe_arith', '_now', '_uuid', 're']"]
    return "\n".join(out) + "\n"


def _param_decl(p: RouteParam) -> str:
    t = PY_TYPES[p.type]
    if p.location == "path":
        return f"{p.name}: {t}"
    if p.required:
        return f"{p.name}: {t} = Query(...)"
    return f"{p.name}: {t} | None = Query(None)"


def _response_model(route: Route, model: AppModel) -> str | None:
    rm = route.response_model
    if rm:
        if rm.startswith("list[") and rm.endswith("]"):
            return f"list[models.{rm[5:-1]}]"
        return f"models.{rm}"
    h = route.handler
    if h.kind == "crud":
        ent = model.entity(h.entity or "")
        if ent is None:
            return None
        if h.op == "list":
            return f"list[models.{ent.name}]"
        if h.op in ("get", "create", "update"):
            return f"models.{ent.name}"
    return None


def gen_route(route: Route, model: AppModel) -> list[str]:
    method = route.method.lower()
    summary = route.summary or f"{route.method} {route.path}"
    responses = {e.status: {"description": e.description or f"Ошибка {e.status}"} for e in route.errors}
    args = [f"{route.path!r}", f"operation_id={route.id!r}", f"summary={summary!r}"]
    rm = _response_model(route, model)
    if rm:
        args.append(f"response_model={rm}")
    if responses:
        args.append(f"responses={responses!r}")
    h = route.handler
    if h.kind == "crud" and h.op == "create":
        args.append("status_code=201")
    lines = [f"@app.{method}(" + ", ".join(args) + ")"]
    decls = [_param_decl(p) for p in route.params]
    body: list[str] = []
    if is_builtin_health(route):
        body = ['return {"status": "ok", "db": db.health()}']
    elif h.kind == "crud":
        ent = model.entity(h.entity or "")
        assert ent is not None
        key = path_params(route.path)[0] if path_params(route.path) else None
        if h.op == "list":
            names = {p.name for p in route.params}
            if "limit" not in names:
                decls.append("limit: int = Query(100, ge=1, le=1000)")
            if "offset" not in names:
                decls.append("offset: int = Query(0, ge=0)")
            filters = [p.name for p in route.params if p.location == "query" and p.name not in ("limit", "offset")]
            fdict = "{" + ", ".join(f"{n!r}: {n}" for n in filters) + "}"
            body = [f"filters = {{k: v for k, v in {fdict}.items() if v is not None}}",
                    f"return db.list_rows({ent.table!r}, limit=limit, offset=offset, filters=filters)"]
        elif h.op == "get":
            body = [f"row = db.get_row({ent.table!r}, {key})", "if row is None:",
                    f"    raise HTTPException(status_code=404, detail={ent.name + ' не найден(а)'!r})", "return row"]
        elif h.op == "create":
            decls.append(f"body: models.{ent.name}Create")
            body = [f"return db.insert({ent.table!r}, body.model_dump())"]
        elif h.op == "update" and route.method == "PATCH":
            decls.append(f"body: models.{ent.name}Update")
            body = ["data = body.model_dump(exclude_unset=True)",
                    f"null_fields = [k for k in {required_update_fields(ent)!r} if k in data and data[k] is None]",
                    "if null_fields:",
                    '    raise HTTPException(status_code=422, detail="Поля не могут быть null: " + ", ".join(null_fields))',
                    f"row = db.update_row({ent.table!r}, {key}, data)", "if row is None:",
                    f"    raise HTTPException(status_code=404, detail={ent.name + ' не найден(а)'!r})", "return row"]
        elif h.op == "update":
            decls.append(f"body: models.{ent.name}Create")
            body = [f"row = db.update_row({ent.table!r}, {key}, body.model_dump())", "if row is None:",
                    f"    raise HTTPException(status_code=404, detail={ent.name + ' не найден(а)'!r})", "return row"]
        elif h.op == "delete":
            body = [f"if not db.delete_row({ent.table!r}, {key}):",
                    f"    raise HTTPException(status_code=404, detail={ent.name + ' не найден(а)'!r})",
                    f'return {{"deleted": True, "{key}": {key}}}']
    else:
        svc = model.service(h.service_id or "")
        fn = model.function(h.service_id or "", h.function_id or "")
        assert svc is not None and fn is not None
        call_args = [f"{p.name}={p.name}" for p in route.params]
        bparams = service_body_params(route, model)
        if bparams and route.method != "GET":
            decls.append(f"body: models.{request_model_name(route)}")
            call_args += [f"{n}=body.{n}" for n, _ in bparams]
        body = [f"return services.{svc.name}.{fn.name}(" + ", ".join(call_args) + ")"]
    lines.append(f"def route_{route.id}(" + ", ".join(decls) + ") -> Any:")
    lines.append(f'    """{summary.replace(chr(34) * 3, "")}"""'.replace("\\", "\\\\"))
    lines += ["    " + b for b in body]
    return lines


def gen_main_py(model: AppModel) -> str:
    title = model.name.replace("\\", "").replace('"', "'")
    out = [HEADER + f'"""FastAPI backend приложения «{title}» (BlockCode App Builder)."""', "",
           "from __future__ import annotations", "", "import sqlite3", "import sys", "from pathlib import Path",
           "from typing import Any", "",
           "from fastapi import FastAPI, HTTPException, Query, Request",
           "from fastapi.responses import JSONResponse", "from fastapi.staticfiles import StaticFiles", "",
           "BASE_DIR = Path(__file__).resolve().parent", "if str(BASE_DIR) not in sys.path:",
           "    sys.path.insert(0, str(BASE_DIR))", "",
           "import database as db  # noqa: E402", "import models  # noqa: E402", "import services  # noqa: E402",
           "", f"app = FastAPI(title={model.name!r}, version='1.0.0')", "db.init_db()", "", "",
           "@app.exception_handler(services.ServiceError)",
           "async def service_error(request: Request, exc: services.ServiceError) -> JSONResponse:",
           '    return JSONResponse(status_code=exc.status, content={"detail": exc.message})', "", "",
           "@app.exception_handler(sqlite3.IntegrityError)",
           "async def integrity_error(request: Request, exc: sqlite3.IntegrityError) -> JSONResponse:",
           '    return JSONResponse(status_code=409, content={"detail": "Нарушено ограничение целостности данных"})',
           "", ""]
    for r in effective_routes(model):
        out += gen_route(r, model)
        out += ["", ""]
    out += ['FRONTEND_DIR = BASE_DIR.parent / "frontend"', "if FRONTEND_DIR.is_dir():",
            '    app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")', ""]
    return "\n".join(out)
