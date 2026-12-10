"""AppModel App Builder (docs/API/CONTRACT.md §6) и его валидация.

Поля с перечислимыми значениями (типы полей, методы, типы UI-узлов) намеренно хранятся как str:
модель с ошибкой можно сохранить и получить понятный список проблем от ``validate_app_model``,
а генерация выполняется только для модели без ошибок.
"""

from __future__ import annotations

import keyword
import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

FIELD_TYPES = ("uuid", "int", "float", "text", "bool", "datetime")
PARAM_TYPES = (*FIELD_TYPES, "json")
HTTP_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
UI_TYPES = ("Container", "Text", "Heading", "Button", "Input", "Textarea", "Select", "Checkbox", "Image", "Card",
            "Table", "Form", "Navigation")
CRUD_OPS = ("list", "get", "create", "update", "delete")
EVENT_ACTIONS = ("call_api", "navigate", "set_text")

IDENT_RE = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")
CLASS_RE = re.compile(r"^[A-Z][A-Za-z0-9]{0,62}$")
NODE_ID_RE = re.compile(r"^[A-Za-z][A-Za-z0-9_-]{0,63}$")
PATH_RE = re.compile(r"^/api(/([A-Za-z0-9_\-]+|\{[a-z_][a-z0-9_]*\}))*$")
PAGE_ROUTE_RE = re.compile(r"^/([a-z0-9_\-]+(/[a-z0-9_\-]+)*)?$")
PATH_PARAM_RE = re.compile(r"\{([a-z_][a-z0-9_]*)\}")


class _M(BaseModel):
    model_config = ConfigDict(extra="ignore")


class ForeignKey(_M):
    entity: str
    field: str


class EntityField(_M):
    name: str
    type: str = "text"
    primary_key: bool = False
    nullable: bool = False
    unique: bool = False
    default: Any = None
    foreign_key: ForeignKey | None = None


class Entity(_M):
    id: str
    name: str
    table: str
    fields: list[EntityField] = Field(default_factory=list)

    @property
    def pk(self) -> EntityField | None:
        pks = [f for f in self.fields if f.primary_key]
        return pks[0] if len(pks) == 1 else None

    def field(self, name: str) -> EntityField | None:
        return next((f for f in self.fields if f.name == name), None)


class Param(_M):
    name: str
    type: str = "text"


class ServiceFunction(_M):
    id: str
    name: str
    params: list[Param] = Field(default_factory=list)
    returns: str = "json"
    logic: dict[str, Any] = Field(default_factory=dict)
    description: str = ""


class Service(_M):
    id: str
    name: str
    functions: list[ServiceFunction] = Field(default_factory=list)


class RouteParam(_M):
    name: str
    location: Literal["path", "query"] = "path"
    type: str = "text"
    required: bool = True


class RouteError(_M):
    status: int
    description: str = ""


class Handler(_M):
    kind: Literal["crud", "service"]
    entity: str | None = None
    op: str | None = None
    service_id: str | None = None
    function_id: str | None = None


class Route(_M):
    id: str
    method: str
    path: str
    summary: str = ""
    params: list[RouteParam] = Field(default_factory=list)
    request_model: str | None = None
    response_model: str | None = None
    errors: list[RouteError] = Field(default_factory=list)
    handler: Handler


class UiEvent(_M):
    action: str
    route_id: str | None = None
    target: str | None = None
    # расширения: текст для set_text, дописывание вместо замены, формат вывода ответа API
    value: str | None = None
    append: bool = False
    format: str | None = None


class UiNode(_M):
    id: str
    type: str
    props: dict[str, Any] = Field(default_factory=dict)
    style: dict[str, Any] = Field(default_factory=dict)
    events: dict[str, UiEvent] = Field(default_factory=dict)
    responsive: dict[str, Any] = Field(default_factory=dict)
    children: list[UiNode] = Field(default_factory=list)


class Page(_M):
    id: str
    name: str
    route: str = "/"
    root: UiNode


class UiSpec(_M):
    pages: list[Page] = Field(default_factory=list)


class BackendSpec(_M):
    services: list[Service] = Field(default_factory=list)


class ApiSpec(_M):
    routes: list[Route] = Field(default_factory=list)


class DbSpec(_M):
    entities: list[Entity] = Field(default_factory=list)


class AppModel(_M):
    version: int = 1
    name: str = "app"
    ui: UiSpec = Field(default_factory=UiSpec)
    backend: BackendSpec = Field(default_factory=BackendSpec)
    api: ApiSpec = Field(default_factory=ApiSpec)
    db: DbSpec = Field(default_factory=DbSpec)

    # быстрый доступ
    def entity(self, eid: str) -> Entity | None:
        return next((e for e in self.db.entities if e.id == eid), None)

    def service(self, sid: str) -> Service | None:
        return next((s for s in self.backend.services if s.id == sid), None)

    def function(self, sid: str, fid: str) -> ServiceFunction | None:
        svc = self.service(sid)
        return next((f for f in svc.functions if f.id == fid), None) if svc else None

    def route(self, rid: str) -> Route | None:
        return next((r for r in self.api.routes if r.id == rid), None)

    def page(self, pid: str) -> Page | None:
        return next((p for p in self.ui.pages if p.id == pid), None)


class AppIssue(BaseModel):
    level: Literal["error", "warning"] = "error"
    code: str
    message: str
    ref: str | None = None


def is_py_ident(name: str) -> bool:
    return bool(IDENT_RE.match(name)) and not keyword.iskeyword(name)


def walk_ui(node: UiNode) -> list[UiNode]:
    out = [node]
    for ch in node.children:
        out.extend(walk_ui(ch))
    return out


def path_params(path: str) -> list[str]:
    return PATH_PARAM_RE.findall(path)


def validate_app_model(model: AppModel) -> list[AppIssue]:
    from .logic import validate_logic

    issues: list[AppIssue] = []

    def err(code: str, message: str, ref: str | None = None, level: str = "error") -> None:
        issues.append(AppIssue(code=code, message=message, ref=ref, level=level))  # type: ignore[arg-type]

    if model.version != 1:
        err("unsupported_version", f"Версия модели {model.version} не поддерживается (ожидается 1)")
    if not model.name.strip() or len(model.name) > 100:
        err("invalid_name", "Имя приложения пустое или длиннее 100 символов")

    # ------------------------------------------------------------------ DB
    seen_ids: set[str] = set()
    tables: set[str] = set()
    names: set[str] = set()
    for ent in model.db.entities:
        ref = f"db.{ent.id}"
        if ent.id in seen_ids:
            err("duplicate_id", f"Повторяющийся id сущности {ent.id}", ref)
        seen_ids.add(ent.id)
        if not is_py_ident(ent.id):
            err("invalid_identifier", f"id сущности «{ent.id}» должен быть идентификатором snake_case", ref)
        if not CLASS_RE.match(ent.name) or keyword.iskeyword(ent.name):
            err("invalid_identifier", f"Имя сущности «{ent.name}» должно быть в PascalCase", ref)
        if ent.name in names:
            err("duplicate_name", f"Повторяющееся имя сущности {ent.name}", ref)
        names.add(ent.name)
        if not is_py_ident(ent.table) or ent.table.startswith("sqlite_"):
            err("invalid_identifier", f"Имя таблицы «{ent.table}» недопустимо", ref)
        if ent.table in tables:
            err("duplicate_table", f"Таблица {ent.table} объявлена дважды", ref)
        tables.add(ent.table)
        fnames: set[str] = set()
        for f in ent.fields:
            fref = f"{ref}.{f.name}"
            if f.name in fnames:
                err("duplicate_field", f"Поле {f.name} в {ent.name} объявлено дважды", fref)
            fnames.add(f.name)
            if not is_py_ident(f.name):
                err("invalid_identifier", f"Имя поля «{f.name}» должно быть идентификатором snake_case", fref)
            if f.type not in FIELD_TYPES:
                err("invalid_field_type", f"Тип поля {ent.name}.{f.name} «{f.type}» не поддерживается "
                                          f"({', '.join(FIELD_TYPES)})", fref)
            if f.primary_key and f.nullable:
                err("nullable_pk", f"Первичный ключ {ent.name}.{f.name} не может быть nullable", fref)
            if f.default is not None and f.type in FIELD_TYPES:
                ok_default = {"int": isinstance(f.default, int) and not isinstance(f.default, bool),
                              "float": isinstance(f.default, int | float) and not isinstance(f.default, bool),
                              "bool": isinstance(f.default, bool),
                              "datetime": f.default == "now" or isinstance(f.default, str),
                              "uuid": isinstance(f.default, str), "text": isinstance(f.default, str)}[f.type]
                if not ok_default:
                    err("invalid_default", f"Значение по умолчанию {ent.name}.{f.name} не соответствует типу",
                        fref)
        pks = [f for f in ent.fields if f.primary_key]
        if len(pks) != 1:
            err("primary_key_required", f"У сущности {ent.name} должен быть ровно один первичный ключ "
                                        f"(найдено {len(pks)})", ref)
        elif pks[0].type not in ("uuid", "int"):
            err("invalid_primary_key", f"Первичный ключ {ent.name}.{pks[0].name} должен быть uuid или int", ref)
    for ent in model.db.entities:
        for f in ent.fields:
            if f.foreign_key is None:
                continue
            fref = f"db.{ent.id}.{f.name}"
            target = model.entity(f.foreign_key.entity)
            tfield = target.field(f.foreign_key.field) if target else None
            if target is None:
                err("unknown_entity", f"Внешний ключ {ent.name}.{f.name} ссылается на несуществующую сущность "
                                      f"«{f.foreign_key.entity}»", fref)
            elif tfield is None:
                err("unknown_field", f"Внешний ключ {ent.name}.{f.name} ссылается на несуществующее поле "
                                     f"{target.name}.{f.foreign_key.field}", fref)
            else:
                if not (tfield.primary_key or tfield.unique):
                    err("fk_not_unique", f"Внешний ключ {ent.name}.{f.name} должен ссылаться на первичный ключ "
                                         f"или уникальное поле", fref)
                if tfield.type != f.type:
                    err("fk_type_mismatch", f"Тип {ent.name}.{f.name} ({f.type}) не совпадает с типом "
                                            f"{target.name}.{tfield.name} ({tfield.type})", fref)

    # -------------------------------------------------------------- services
    sids: set[str] = set()
    for svc in model.backend.services:
        sref = f"backend.{svc.id}"
        if svc.id in sids:
            err("duplicate_id", f"Повторяющийся id сервиса {svc.id}", sref)
        sids.add(svc.id)
        if not CLASS_RE.match(svc.name):
            err("invalid_identifier", f"Имя сервиса «{svc.name}» должно быть в PascalCase", sref)
        fids: set[str] = set()
        fnames = set()
        for fn in svc.functions:
            fref = f"{sref}.{fn.id}"
            if fn.id in fids:
                err("duplicate_id", f"Повторяющийся id функции {fn.id} в {svc.name}", fref)
            fids.add(fn.id)
            if not is_py_ident(fn.name) or fn.name in fnames:
                err("invalid_identifier", f"Имя функции «{fn.name}» недопустимо или повторяется", fref)
            fnames.add(fn.name)
            pnames: set[str] = set()
            for p in fn.params:
                if not is_py_ident(p.name) or p.name in pnames or p.name.startswith("_"):
                    err("invalid_identifier", f"Параметр «{p.name}» функции {svc.name}.{fn.name} недопустим", fref)
                pnames.add(p.name)
                if p.type not in PARAM_TYPES:
                    err("invalid_param_type", f"Тип параметра {p.name} «{p.type}» не поддерживается", fref)
            for msg in validate_logic(fn, model):
                err("invalid_logic", f"{svc.name}.{fn.name}: {msg}", fref)

    # ------------------------------------------------------------------ API
    rids: set[str] = set()
    signatures: set[tuple[str, str]] = set()
    for r in model.api.routes:
        rref = f"api.{r.id}"
        if r.id in rids:
            err("duplicate_id", f"Повторяющийся id маршрута {r.id}", rref)
        rids.add(r.id)
        if not is_py_ident(r.id):
            err("invalid_identifier", f"id маршрута «{r.id}» должен быть идентификатором snake_case", rref)
        if r.method not in HTTP_METHODS:
            err("invalid_method", f"Метод {r.method} не поддерживается", rref)
        if not PATH_RE.match(r.path):
            err("invalid_path", f"Путь «{r.path}» должен начинаться с /api/ и состоять из сегментов "
                                f"[A-Za-z0-9_-] или {{param}}", rref)
        sig = (r.method, PATH_PARAM_RE.sub("{}", r.path))
        if sig in signatures:
            err("duplicate_route", f"Маршрут {r.method} {r.path} объявлен дважды", rref)
        signatures.add(sig)
        declared_path = [rp.name for rp in r.params if rp.location == "path"]
        in_path = path_params(r.path)
        for name in in_path:
            if name not in declared_path:
                err("undeclared_path_param", f"Параметр пути {{{name}}} не описан в params", rref)
        for name in declared_path:
            if name not in in_path:
                err("unknown_path_param", f"Параметр {name} (path) отсутствует в пути {r.path}", rref)
        for rp in r.params:
            if not is_py_ident(rp.name):
                err("invalid_identifier", f"Имя параметра «{rp.name}» недопустимо", rref)
            if rp.type not in FIELD_TYPES:
                err("invalid_param_type", f"Тип параметра {rp.name} «{rp.type}» не поддерживается", rref)
        for e in r.errors:
            if not 400 <= e.status <= 599:
                err("invalid_error_status", f"Код ошибки {e.status} должен быть 4xx/5xx", rref)
        h = r.handler
        if h.kind == "crud":
            rent = model.entity(h.entity or "")
            if rent is None:
                err("unknown_entity", f"Маршрут {r.id}: сущность «{h.entity}» не найдена", rref)
            if h.op not in CRUD_OPS:
                err("invalid_crud_op", f"Маршрут {r.id}: операция «{h.op}» не из {', '.join(CRUD_OPS)}", rref)
            elif h.op in ("get", "update", "delete") and len(in_path) != 1:
                err("crud_key_required", f"Маршрут {r.id}: операция {h.op} требует ровно один параметр пути "
                                         f"(ключ записи)", rref)
            expected = {"list": "GET", "get": "GET", "create": "POST", "update": ("PUT", "PATCH"),
                        "delete": "DELETE"}.get(h.op or "")
            if expected and r.method not in (expected if isinstance(expected, tuple) else (expected,)):
                err("crud_method_mismatch", f"Маршрут {r.id}: операция {h.op} не сочетается с методом {r.method}",
                    rref, "warning")
            if rent is not None and h.op == "list":
                for rp in r.params:
                    if rp.location == "query" and rp.name not in ("limit", "offset") and rent.field(rp.name) is None:
                        err("unknown_field", f"Маршрут {r.id}: фильтр {rp.name} — нет такого поля в {rent.name}",
                            rref)
        else:
            rfn = model.function(h.service_id or "", h.function_id or "")
            if rfn is None:
                err("unknown_service", f"Маршрут {r.id}: функция сервиса {h.service_id}.{h.function_id} "
                                       f"не найдена", rref)
            else:
                fparams = {fp.name for fp in rfn.params}
                for rp in r.params:
                    if rp.name not in fparams:
                        err("unknown_param", f"Маршрут {r.id}: параметр {rp.name} не принимается функцией "
                                             f"{rfn.name}", rref)
                if r.method == "GET" and any(fp.name not in {x.name for x in r.params} for fp in rfn.params):
                    err("get_with_body", f"Маршрут {r.id}: GET не может передавать параметры в теле — "
                                         f"опишите их как query", rref)
        known_models = {e.name for e in model.db.entities} | {e.name + "Create" for e in model.db.entities}
        for label, mname in (("request_model", r.request_model), ("response_model", r.response_model)):
            if mname:
                inner = mname[5:-1] if mname.startswith("list[") and mname.endswith("]") else mname
                if inner not in known_models:
                    err("unknown_model", f"Маршрут {r.id}: {label} «{mname}» не найдена среди моделей", rref)

    # ------------------------------------------------------------------- UI
    page_ids: set[str] = set()
    page_routes: set[str] = set()
    node_ids: set[str] = set()
    all_nodes: list[tuple[Page, UiNode]] = []
    for page in model.ui.pages:
        pref = f"ui.{page.id}"
        if page.id in page_ids:
            err("duplicate_id", f"Повторяющийся id страницы {page.id}", pref)
        page_ids.add(page.id)
        if not NODE_ID_RE.match(page.id):
            err("invalid_identifier", f"id страницы «{page.id}» недопустим", pref)
        if not PAGE_ROUTE_RE.match(page.route):
            err("invalid_page_route", f"Маршрут страницы «{page.route}» недопустим", pref)
        if page.route in page_routes:
            err("duplicate_page_route", f"Маршрут страницы {page.route} используется дважды", pref)
        page_routes.add(page.route)
        for node in walk_ui(page.root):
            all_nodes.append((page, node))
            if node.id in node_ids:
                err("duplicate_id", f"Повторяющийся id UI-элемента {node.id}", f"ui.{node.id}")
            node_ids.add(node.id)
            if not NODE_ID_RE.match(node.id):
                err("invalid_identifier", f"id UI-элемента «{node.id}» недопустим", f"ui.{node.id}")
            if node.type not in UI_TYPES:
                err("unknown_component", f"Тип компонента «{node.type}» не поддерживается", f"ui.{node.id}")
    for _page, node in all_nodes:
        for ev_name, ev in node.events.items():
            nref = f"ui.{node.id}.{ev_name}"
            if ev_name != "on_click":
                err("unknown_event", f"Событие {ev_name} не поддерживается (только on_click)", nref)
            if ev.action not in EVENT_ACTIONS:
                err("unknown_action", f"Действие «{ev.action}» не поддерживается", nref)
            elif ev.action == "call_api":
                if model.route(ev.route_id or "") is None:
                    err("unknown_route", f"Элемент {node.id}: маршрут API «{ev.route_id}» не найден", nref)
                if ev.target and ev.target not in node_ids:
                    err("unknown_target", f"Элемент {node.id}: цель «{ev.target}» не найдена", nref)
            elif ev.action == "navigate":
                if ev.target not in page_ids:
                    err("unknown_page", f"Элемент {node.id}: страница «{ev.target}» не найдена", nref)
            elif ev.action == "set_text" and ev.target not in node_ids:
                err("unknown_target", f"Элемент {node.id}: цель «{ev.target}» не найдена", nref)
    return issues


def has_errors(issues: list[AppIssue]) -> bool:
    return any(i.level == "error" for i in issues)
