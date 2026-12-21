"""Deterministic Python architecture analyzer based on the standard ``ast`` module.

Produces a UPG fragment for one or more project files:

* modules / packages, classes, functions, methods, parameters, module variables;
* imports (internal vs external), module dependencies and dependency cycles;
* supported calls (local functions, imported names, ``module.func``, ``self.method``,
  class instantiation) — unresolved calls are reported, never invented;
* method calls on instances with a statically known class (``x = Cls(...)`` as the only binding of ``x``
  in the function or module, ``Cls(...).m()``) and ``super().m()`` — edges with confidence ``inferred``;
* inheritance (resolved to project classes when possible, otherwise external);
* global READS / WRITES of module variables from functions;
* FastAPI endpoints (``@app.get(...)``) and Pydantic models as APIEndpoint / DataModel.

No code is executed. Dynamic behaviour (getattr, monkey patching, eval...) is out of scope
and documented as a limitation of static analysis.
"""

from __future__ import annotations

import ast
import time
from dataclasses import dataclass, field
from typing import Any

from pydantic import BaseModel, Field

from .upg import (
    Confidence,
    EdgeKind,
    NodeKind,
    SourceRange,
    UPGEdge,
    UPGGraph,
    UPGNode,
    edge_id,
    file_version,
    node_id,
)

HTTP_METHODS = {"get", "post", "put", "delete", "patch", "head", "options"}


class Diagnostic(BaseModel):
    file: str
    line: int
    col: int = 0
    end_line: int | None = None
    end_col: int | None = None
    severity: str = "error"  # error | warning | info
    code: str
    message: str


class UnresolvedCall(BaseModel):
    file: str
    line: int
    caller: str
    expr: str


class AnalysisResult(BaseModel):
    project_id: str
    graph: UPGGraph
    diagnostics: list[Diagnostic] = Field(default_factory=list)
    cycles: list[list[str]] = Field(default_factory=list)
    unresolved_calls: list[UnresolvedCall] = Field(default_factory=list)
    metrics: dict[str, Any] = Field(default_factory=dict)


def module_name_for(path: str) -> str:
    p = path.replace("\\", "/").lstrip("./")
    if p.endswith(".py"):
        p = p[:-3]
    parts = [x for x in p.split("/") if x]
    if parts and parts[-1] == "__init__":
        parts = parts[:-1]
    return ".".join(parts) or "__main__"


def _rng(file: str, node: ast.AST) -> SourceRange:
    return SourceRange(
        file=file,
        line=getattr(node, "lineno", 1),
        col=getattr(node, "col_offset", 0),
        end_line=getattr(node, "end_lineno", None),
        end_col=getattr(node, "end_col_offset", None),
    )


def _dotted(expr: ast.AST) -> str | None:
    if isinstance(expr, ast.Name):
        return expr.id
    if isinstance(expr, ast.Attribute):
        base = _dotted(expr.value)
        return f"{base}.{expr.attr}" if base else None
    return None


@dataclass
class _Module:
    path: str
    name: str
    tree: ast.Module
    version: str
    node_id: str
    # name -> node id of top-level definitions
    defs: dict[str, str] = field(default_factory=dict)
    classes: dict[str, str] = field(default_factory=dict)
    class_methods: dict[str, dict[str, str]] = field(default_factory=dict)
    variables: dict[str, str] = field(default_factory=dict)
    # local alias -> ("module", modname) | ("symbol", modname, symbol)
    aliases: dict[str, tuple[str, ...]] = field(default_factory=dict)
    # module variable -> class id, когда единственное связывание имени в модуле — ``x = Cls(...)``
    instances: dict[str, str] = field(default_factory=dict)


class ProjectAnalyzer:
    def __init__(self, project_id: str = "default") -> None:
        self.project_id = project_id
        self.graph = UPGGraph(project_id=project_id)
        self.diagnostics: list[Diagnostic] = []
        self.unresolved: list[UnresolvedCall] = []
        self.modules: dict[str, _Module] = {}
        self.external: dict[str, str] = {}
        self._project_node = node_id(NodeKind.PROJECT, project_id, "root")
        # Индексы для O(1)-проверок вместо UPGGraph.add_node/add_edge, которые строят множество id
        # на каждый вызов (квадратичное время на больших проектах; дефект D3 в docs/RESEARCH).
        self._node_ids: set[str] = set()
        self._edge_ids: set[str] = set()
        self._bases: dict[str, list[str]] = {}  # id класса → id базовых классов (INHERITS)
        self._class_index: dict[str, tuple[_Module, str]] = {}  # id класса проекта → (модуль, имя)
        self._patched: set[tuple[str, str]] = set()  # (id класса, метод), подменяемые присваиванием
        self._patched_funcs: set[str] = set()  # id функций модулей, подменяемых «модуль.f = ...»

    # -------------------------------------------------------------- public API
    def analyze(self, files: dict[str, str]) -> AnalysisResult:
        started = time.perf_counter()
        self._add_node(UPGNode(id=self._project_node, kind=NodeKind.PROJECT, name=self.project_id,
                                    project_id=self.project_id))
        py_files = {p: c for p, c in sorted(files.items()) if p.endswith(".py")}
        total_lines = 0
        for path, content in py_files.items():
            total_lines += content.count("\n") + 1
            self._register_file(path, content)
        for mod in self.modules.values():
            self._collect_definitions(mod)
        for mod in self.modules.values():
            self._collect_imports(mod)
        # Наследование — отдельным проходом до тел функций: иначе разрешение self.method() через
        # несколько уровней наследования зависело от порядка файлов (дефект D2 в docs/RESEARCH).
        for mod in self.modules.values():
            self._collect_inheritance(mod)
        for mod in self.modules.values():
            self._collect_bodies(mod)
        cycles = self._module_cycles()
        for cyc in cycles:
            self.diagnostics.append(Diagnostic(
                file=self.modules[cyc[0]].path if cyc[0] in self.modules else cyc[0], line=1,
                severity="warning", code="import-cycle",
                message="Циклическая зависимость модулей: " + " → ".join(cyc + [cyc[0]])))
        elapsed = (time.perf_counter() - started) * 1000
        return AnalysisResult(
            project_id=self.project_id,
            graph=self.graph,
            diagnostics=self.diagnostics,
            cycles=cycles,
            unresolved_calls=self.unresolved,
            metrics={"files": len(py_files), "lines": total_lines, "elapsed_ms": round(elapsed, 3),
                     **self.graph.stats()},
        )

    # -------------------------------------------------------------- phase 1
    def _register_file(self, path: str, content: str) -> None:
        ver = file_version(content)
        self.graph.file_versions[path] = ver
        fid = node_id(NodeKind.FILE, self.project_id, path)
        self._add_node(UPGNode(id=fid, kind=NodeKind.FILE, name=path.split("/")[-1], qualname=path,
                                    project_id=self.project_id, file=path, file_version=ver,
                                    parent=self._project_node))
        self._edge(EdgeKind.CONTAINS, self._project_node, fid, None)
        try:
            tree = ast.parse(content, filename=path, type_comments=False)
        except SyntaxError as exc:
            self.diagnostics.append(Diagnostic(
                file=path, line=exc.lineno or 1, col=max((exc.offset or 1) - 1, 0),
                end_line=getattr(exc, "end_lineno", None), end_col=getattr(exc, "end_offset", None),
                severity="error", code="syntax-error", message=f"Синтаксическая ошибка: {exc.msg}"))
            return
        name = module_name_for(path)
        mid = node_id(NodeKind.MODULE, self.project_id, name)
        doc = ast.get_docstring(tree)
        self._add_node(UPGNode(id=mid, kind=NodeKind.MODULE, name=name, qualname=name,
                                    project_id=self.project_id, file=path, file_version=ver,
                                    range=SourceRange(file=path, line=1, col=0,
                                                      end_line=content.count("\n") + 1),
                                    parent=fid, attrs={"doc": doc or ""}))
        self._edge(EdgeKind.CONTAINS, fid, mid, None, path)
        if "." in name:
            pkg = name.rsplit(".", 1)[0]
            pid = node_id(NodeKind.PACKAGE, self.project_id, pkg)
            self._add_node(UPGNode(id=pid, kind=NodeKind.PACKAGE, name=pkg, qualname=pkg,
                                        project_id=self.project_id, parent=self._project_node))
            self._edge(EdgeKind.CONTAINS, pid, mid, None)
        self.modules[name] = _Module(path=path, name=name, tree=tree, version=ver, node_id=mid)

    # -------------------------------------------------------------- phase 2
    def _collect_definitions(self, mod: _Module) -> None:
        for stmt in mod.tree.body:
            if isinstance(stmt, ast.FunctionDef | ast.AsyncFunctionDef):
                fid = self._function_node(mod, stmt, mod.node_id, stmt.name, NodeKind.FUNCTION)
                mod.defs[stmt.name] = fid
            elif isinstance(stmt, ast.ClassDef):
                cid = node_id(NodeKind.CLASS, self.project_id, mod.name, stmt.name)
                self._add_node(UPGNode(
                    id=cid, kind=NodeKind.CLASS, name=stmt.name, qualname=f"{mod.name}.{stmt.name}",
                    project_id=self.project_id, file=mod.path, file_version=mod.version,
                    range=_rng(mod.path, stmt), parent=mod.node_id,
                    attrs={"doc": ast.get_docstring(stmt) or "",
                           "bases": [_dotted(b) or ast.unparse(b) for b in stmt.bases],
                           "decorators": [ast.unparse(d) for d in stmt.decorator_list]}))
                self._edge(EdgeKind.CONTAINS, mod.node_id, cid, stmt, mod.path)
                mod.defs[stmt.name] = cid
                mod.classes[stmt.name] = cid
                self._class_index[cid] = (mod, stmt.name)
                methods: dict[str, str] = {}
                for item in stmt.body:
                    if isinstance(item, ast.FunctionDef | ast.AsyncFunctionDef):
                        methods[item.name] = self._function_node(
                            mod, item, cid, f"{stmt.name}.{item.name}", NodeKind.METHOD)
                    elif isinstance(item, ast.Assign | ast.AnnAssign):
                        for tname in self._assign_targets(item):
                            vid = node_id(NodeKind.VARIABLE, self.project_id, mod.name, stmt.name, tname)
                            self._add_node(UPGNode(
                                id=vid, kind=NodeKind.VARIABLE, name=tname,
                                qualname=f"{mod.name}.{stmt.name}.{tname}", project_id=self.project_id,
                                file=mod.path, file_version=mod.version, range=_rng(mod.path, item),
                                parent=cid, attrs={"scope": "class"}))
                            self._edge(EdgeKind.CONTAINS, cid, vid, item, mod.path)
                mod.class_methods[stmt.name] = methods
                if self._is_pydantic_model(stmt):
                    did = node_id(NodeKind.DATA_MODEL, self.project_id, mod.name, stmt.name)
                    fields = [t for item in stmt.body if isinstance(item, ast.AnnAssign)
                              for t in self._assign_targets(item)]
                    self._add_node(UPGNode(
                        id=did, kind=NodeKind.DATA_MODEL, name=stmt.name, qualname=f"{mod.name}.{stmt.name}",
                        project_id=self.project_id, file=mod.path, file_version=mod.version,
                        range=_rng(mod.path, stmt), parent=cid, attrs={"fields": fields}))
                    self._edge(EdgeKind.IMPLEMENTS, cid, did, stmt, mod.path)
            elif isinstance(stmt, ast.Assign | ast.AnnAssign | ast.AugAssign):
                for tname in self._assign_targets(stmt):
                    if tname in mod.variables:
                        continue
                    vid = node_id(NodeKind.VARIABLE, self.project_id, mod.name, tname)
                    self._add_node(UPGNode(
                        id=vid, kind=NodeKind.VARIABLE, name=tname, qualname=f"{mod.name}.{tname}",
                        project_id=self.project_id, file=mod.path, file_version=mod.version,
                        range=_rng(mod.path, stmt), parent=mod.node_id, attrs={"scope": "module"}))
                    self._edge(EdgeKind.CONTAINS, mod.node_id, vid, stmt, mod.path)
                    mod.variables[tname] = vid

    def _function_node(self, mod: _Module, fn: ast.FunctionDef | ast.AsyncFunctionDef, parent: str,
                       qual: str, kind: NodeKind) -> str:
        fid = node_id(kind, self.project_id, mod.name, qual)
        args = [a.arg for a in fn.args.posonlyargs + fn.args.args + fn.args.kwonlyargs]
        self._add_node(UPGNode(
            id=fid, kind=kind, name=fn.name, qualname=f"{mod.name}.{qual}", project_id=self.project_id,
            file=mod.path, file_version=mod.version, range=_rng(mod.path, fn), parent=parent,
            attrs={"doc": ast.get_docstring(fn) or "", "args": args,
                   "async": isinstance(fn, ast.AsyncFunctionDef),
                   "returns": ast.unparse(fn.returns) if fn.returns else None,
                   "decorators": [ast.unparse(d) for d in fn.decorator_list],
                   "complexity": _cyclomatic(fn)}))
        self._edge(EdgeKind.CONTAINS, parent, fid, fn, mod.path)
        all_args = fn.args.posonlyargs + fn.args.args + fn.args.kwonlyargs
        if fn.args.vararg:
            all_args.append(fn.args.vararg)
        if fn.args.kwarg:
            all_args.append(fn.args.kwarg)
        for a in all_args:
            pid = node_id(NodeKind.PARAMETER, self.project_id, mod.name, qual, a.arg)
            self._add_node(UPGNode(
                id=pid, kind=NodeKind.PARAMETER, name=a.arg, qualname=f"{mod.name}.{qual}.{a.arg}",
                project_id=self.project_id, file=mod.path, file_version=mod.version, range=_rng(mod.path, a),
                parent=fid, attrs={"annotation": ast.unparse(a.annotation) if a.annotation else None}))
            self._edge(EdgeKind.CONTAINS, fid, pid, a, mod.path)
        for dec in fn.decorator_list:
            self._maybe_endpoint(mod, dec, fid, fn)
        return fid

    def _maybe_endpoint(self, mod: _Module, dec: ast.expr, fid: str, fn: ast.AST) -> None:
        if not isinstance(dec, ast.Call) or not isinstance(dec.func, ast.Attribute):
            return
        method = dec.func.attr.lower()
        if method not in HTTP_METHODS or not dec.args or not isinstance(dec.args[0], ast.Constant):
            return
        route = str(dec.args[0].value)
        eid = node_id(NodeKind.API_ENDPOINT, self.project_id, mod.name, method.upper(), route)
        self._add_node(UPGNode(
            id=eid, kind=NodeKind.API_ENDPOINT, name=f"{method.upper()} {route}",
            qualname=f"{mod.name}:{method.upper()} {route}", project_id=self.project_id, file=mod.path,
            file_version=mod.version, range=_rng(mod.path, dec), parent=mod.node_id,
            attrs={"method": method.upper(), "path": route}))
        self._edge(EdgeKind.MAPS_TO, eid, fid, fn, mod.path)

    # -------------------------------------------------------------- phase 3
    def _collect_imports(self, mod: _Module) -> None:
        patched: list[tuple[str, str]] = []  # (имя класса в модуле, атрибут) для «Класс.атрибут = ...»
        for stmt in ast.walk(mod.tree):
            if isinstance(stmt, ast.Attribute) and isinstance(stmt.ctx, ast.Store | ast.Del):
                dotted = _dotted(stmt.value)
                if dotted:
                    patched.append((dotted, stmt.attr))
            elif isinstance(stmt, ast.Import):
                for alias in stmt.names:
                    target = self._resolve_module(alias.name)
                    local = alias.asname or alias.name.split(".")[0]
                    mod.aliases[local] = ("module", alias.name if alias.asname else alias.name.split(".")[0])
                    self._import_edge(mod, stmt, alias.name, target)
            elif isinstance(stmt, ast.ImportFrom):
                base = self._absolute_from(mod, stmt)
                for alias in stmt.names:
                    local = alias.asname or alias.name
                    sub = f"{base}.{alias.name}" if base else alias.name
                    if sub in self.modules:
                        mod.aliases[local] = ("module", sub)
                        self._import_edge(mod, stmt, sub, sub)
                    else:
                        mod.aliases[local] = ("symbol", base, alias.name)
                        self._import_edge(mod, stmt, base, self._resolve_module(base), alias.name)
        # Подмена метода класса во время исполнения (monkey patching): вызовы этого метода через экземпляр
        # не разрешаются — статически неизвестно, какая реализация будет вызвана.
        for dotted, attr in patched:
            cid = self._resolve_symbol(mod, dotted, kinds=("class",))
            if cid in self._class_index:
                self._patched.add((cid, attr))
                continue
            # «модуль.функция = ...»: вызовы модуль.функция() не разрешаются (имя, импортированное через
            # from … import, подмена не затрагивает)
            target = self._resolve_symbol(mod, f"{dotted}.{attr}", kinds=("function",))
            if target and dotted.split(".")[0] in mod.aliases and mod.aliases[dotted.split(".")[0]][0] == "module":
                self._patched_funcs.add(target)

    def _absolute_from(self, mod: _Module, stmt: ast.ImportFrom) -> str:
        if not stmt.level:
            return stmt.module or ""
        parts = mod.name.split(".")
        is_pkg = mod.path.endswith("__init__.py")
        base_parts = parts if is_pkg else parts[:-1]
        if stmt.level > 1:
            base_parts = base_parts[: len(base_parts) - (stmt.level - 1)]
        if stmt.module:
            base_parts = base_parts + stmt.module.split(".")
        return ".".join(base_parts)

    def _resolve_module(self, name: str) -> str | None:
        if name in self.modules:
            return name
        return None

    def _import_edge(self, mod: _Module, stmt: ast.AST, name: str, internal: str | None,
                     symbol: str | None = None) -> None:
        iid = node_id(NodeKind.IMPORT, self.project_id, mod.name, f"{name}{'.' + symbol if symbol else ''}",
                      str(getattr(stmt, "lineno", 0)))
        self._add_node(UPGNode(
            id=iid, kind=NodeKind.IMPORT, name=f"{name}{'.' + symbol if symbol else ''}",
            qualname=f"{mod.name}:{name}", project_id=self.project_id, file=mod.path,
            file_version=mod.version, range=_rng(mod.path, stmt), parent=mod.node_id,
            attrs={"module": name, "symbol": symbol, "internal": internal is not None}))
        self._edge(EdgeKind.CONTAINS, mod.node_id, iid, stmt, mod.path)
        if internal:
            target = self.modules[internal].node_id
            self._edge(EdgeKind.IMPORTS, mod.node_id, target, stmt, mod.path, discriminator=str(stmt.lineno)
                       if hasattr(stmt, "lineno") else "")
            if internal != mod.name:
                self._edge(EdgeKind.DEPENDS_ON, mod.node_id, target, None, mod.path)
        else:
            top = name.split(".")[0] if name else "?"
            ext = self.external.get(top)
            if not ext:
                ext = node_id(NodeKind.PACKAGE, self.project_id, "external", top)
                self.external[top] = ext
                self._add_node(UPGNode(id=ext, kind=NodeKind.PACKAGE, name=top, qualname=top,
                                            project_id=self.project_id, attrs={"external": True}))
            self._edge(EdgeKind.IMPORTS, mod.node_id, ext, stmt, mod.path,
                       discriminator=str(getattr(stmt, "lineno", "")))

    # -------------------------------------------------------------- phase 4
    def _collect_bodies(self, mod: _Module) -> None:
        module_level = [s for s in mod.tree.body
                        if not isinstance(s, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef)]
        module_nodes = [n for stmt in module_level for n in ast.walk(stmt)]
        mod.instances = self._instance_types(mod, module_nodes, set())
        if mod.instances:  # полный обход модуля — только когда есть кандидаты
            rebound = {n for node in ast.walk(mod.tree) if isinstance(node, ast.Global) for n in node.names}
            mod.instances = {k: v for k, v in mod.instances.items() if k not in rebound}
        for stmt in mod.tree.body:
            if isinstance(stmt, ast.FunctionDef | ast.AsyncFunctionDef):
                self._scan_function(mod, stmt, mod.defs[stmt.name], None)
            elif isinstance(stmt, ast.ClassDef):
                for item in stmt.body:
                    if isinstance(item, ast.FunctionDef | ast.AsyncFunctionDef):
                        self._scan_function(mod, item, mod.class_methods[stmt.name][item.name], stmt.name)
            else:
                # module-level statements: calls from module scope
                self._scan_calls(mod, stmt, mod.node_id, None, set(), mod.instances)

    def _instance_types(self, mod: _Module, nodes: list[ast.AST], shadowed: set[str],
                        excluded: frozenset[str] = frozenset()) -> dict[str, str]:
        """Имена, все связывания которых среди ``nodes`` — ``имя = Класс(...)`` одного класса проекта.

        Любое другое связывание имени (параметр, цикл, ``with``, распаковка, ``+=``, другой класс)
        исключает его: тип выводится только там, где он однозначен без исполнения кода.
        """
        stores: dict[str, int] = {}
        typed: dict[str, list[str]] = {}
        for node in nodes:
            if isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                stores[node.id] = stores.get(node.id, 0) + 1
            elif isinstance(node, ast.arg | ast.alias):
                name = node.arg if isinstance(node, ast.arg) else (node.asname or node.name.split(".")[0])
                stores[name] = stores.get(name, 0) + 2  # параметр/импорт — никогда не тип экземпляра
            elif isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef):
                stores[node.name] = stores.get(node.name, 0) + 2
            if isinstance(node, ast.Assign | ast.AnnAssign) and node.value is not None:
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                if len(targets) == 1 and isinstance(targets[0], ast.Name) and isinstance(node.value, ast.Call):
                    cid = self._class_of_call(mod, node.value, shadowed)
                    if cid:
                        typed.setdefault(targets[0].id, []).append(cid)
        return {name: cids[0] for name, cids in typed.items()
                if len(set(cids)) == 1 and stores.get(name, 0) == len(cids) and name not in excluded}

    def _class_of_call(self, mod: _Module, call: ast.Call, shadowed: set[str]) -> str | None:
        dotted = _dotted(call.func)
        if not dotted or dotted.split(".")[0] in shadowed:
            return None
        target = self._resolve_symbol(mod, dotted, kinds=("class",))
        return target if target in self._class_index else None

    def _method_of(self, cid: str, name: str) -> str | None:
        """Метод ``name`` класса ``cid`` проекта: собственный или унаследованный (обход баз в глубину)."""
        owner = self._class_index.get(cid)
        if owner is None or (cid, name) in self._patched:
            return None
        hit = owner[0].class_methods.get(owner[1], {}).get(name) or self._inherited_method(owner[0], owner[1], name)
        if hit and any((base, name) in self._patched for base in self._bases.get(cid, [])):
            return None
        return hit

    def _super_method(self, mod: _Module, cls: str, name: str) -> str | None:
        """``super().name()`` внутри класса ``cls``: поиск только в базовых классах проекта."""
        for base in self._bases.get(mod.classes.get(cls, ""), []):
            hit = self._method_of(base, name)
            if hit:
                return hit
        return None

    def _collect_inheritance(self, mod: _Module) -> None:
        for stmt in mod.tree.body:
            if isinstance(stmt, ast.ClassDef):
                cid = mod.classes[stmt.name]
                for base in stmt.bases:
                    self._inherits(mod, cid, base, stmt)

    def _inherits(self, mod: _Module, cid: str, base: ast.expr, stmt: ast.ClassDef) -> None:
        dotted = _dotted(base)
        if not dotted:
            return
        target = self._resolve_symbol(mod, dotted, kinds=("class",))
        if target:
            self._edge(EdgeKind.INHERITS, cid, target, stmt, mod.path)
            self._bases.setdefault(cid, []).append(target)
        else:
            ext = node_id(NodeKind.CLASS, self.project_id, "external", dotted)
            self._add_node(UPGNode(id=ext, kind=NodeKind.CLASS, name=dotted, qualname=dotted,
                                        project_id=self.project_id, attrs={"external": True},
                                        confidence=Confidence.INFERRED))
            self._edge(EdgeKind.INHERITS, cid, ext, stmt, mod.path, confidence=Confidence.INFERRED)

    def _scan_function(self, mod: _Module, fn: ast.FunctionDef | ast.AsyncFunctionDef, fid: str,
                       cls: str | None) -> None:
        # Один обход тела функции на все проходы: ast.walk — основная доля времени анализа (OPE-005).
        body_nodes = [n for stmt in fn.body for n in ast.walk(stmt)]
        header: list[ast.AST] = [fn.args, *fn.decorator_list, *([fn.returns] if fn.returns else [])]
        fn_nodes = [n for h in header for n in ast.walk(h)] + body_nodes
        local_names = {a.arg for a in fn.args.posonlyargs + fn.args.args + fn.args.kwonlyargs}
        globals_declared: set[str] = set()
        for node in fn_nodes:
            if isinstance(node, ast.Global):
                globals_declared.update(node.names)
            elif isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store):
                local_names.add(node.id)
        local_names -= globals_declared
        params = frozenset(a.arg for a in fn.args.posonlyargs + fn.args.args + fn.args.kwonlyargs)
        params |= {a.arg for a in (fn.args.vararg, fn.args.kwarg) if a is not None}
        own = self._instance_types(mod, body_nodes, local_names, params | globals_declared)
        instances = {**{k: v for k, v in mod.instances.items() if k not in local_names}, **own}
        for node in fn_nodes:
            if isinstance(node, ast.Name) and node.id in mod.variables:
                if isinstance(node.ctx, ast.Store) and node.id in globals_declared:
                    self._edge(EdgeKind.WRITES, fid, mod.variables[node.id], node, mod.path)
                elif isinstance(node.ctx, ast.Load) and node.id not in local_names:
                    self._edge(EdgeKind.READS, fid, mod.variables[node.id], node, mod.path)
        self._scan_calls(mod, fn, fid, cls, local_names, instances, nodes=body_nodes)

    def _scan_calls(self, mod: _Module, root: ast.AST, caller: str, cls: str | None,
                    local_names: set[str], instances: dict[str, str] | None = None,
                    nodes: list[ast.AST] | None = None) -> None:
        instances = instances or {}
        for node in (nodes if nodes is not None else ast.walk(root)):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            target: str | None = None
            inferred: str | None = None  # вид вывода типа получателя для рёбер с confidence=inferred
            dotted = _dotted(func)
            if isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) \
                    and func.value.id in ("self", "cls") and cls:
                target = mod.class_methods.get(cls, {}).get(func.attr)
                if not target:
                    target = self._inherited_method(mod, cls, func.attr)
            elif isinstance(func, ast.Attribute) and isinstance(func.value, ast.Name) \
                    and func.value.id in instances:
                target, inferred = self._method_of(instances[func.value.id], func.attr), "instance"
            elif isinstance(func, ast.Attribute) and isinstance(func.value, ast.Call):
                inner = func.value
                if cls and isinstance(inner.func, ast.Name) and inner.func.id == "super" \
                        and not inner.args and "super" not in local_names:
                    target, inferred = self._super_method(mod, cls, func.attr), "super"
                else:
                    cid = self._class_of_call(mod, inner, local_names)
                    if cid:
                        target, inferred = self._method_of(cid, func.attr), "instance"
            elif dotted and dotted.split(".")[0] not in local_names:
                target = self._resolve_symbol(mod, dotted, kinds=("function", "class"))
                if target in self._patched_funcs and "." in dotted:
                    target = None
            if target:
                kind_attr = "instantiation" if target.startswith("class:") else "call"
                attrs: dict[str, Any] = {"call_kind": kind_attr}
                if inferred:
                    attrs["receiver"] = inferred
                self._edge(EdgeKind.CALLS, caller, target, node, mod.path,
                           discriminator=f"{node.lineno}:{node.col_offset}", attrs=attrs,
                           confidence=Confidence.INFERRED if inferred else Confidence.CONFIRMED)
            elif dotted and not _is_builtin(dotted):
                self.unresolved.append(UnresolvedCall(file=mod.path, line=node.lineno, caller=caller,
                                                      expr=dotted))

    def _inherited_method(self, mod: _Module, cls: str, name: str) -> str | None:
        cid = mod.classes.get(cls)
        seen: set[str] = set()
        frontier = [cid] if cid else []
        while frontier:
            cur = frontier.pop()
            if cur in seen:
                continue
            seen.add(cur)
            for target in self._bases.get(cur, []):
                owner = self._class_index.get(target)
                if owner is not None:
                    hit = owner[0].class_methods.get(owner[1], {}).get(name)
                    if hit:
                        return hit
                frontier.append(target)
        return None

    def _resolve_symbol(self, mod: _Module, dotted: str, kinds: tuple[str, ...]) -> str | None:
        parts = dotted.split(".")
        head = parts[0]
        if len(parts) == 1:
            if head in mod.defs:
                return mod.defs[head]
            alias = mod.aliases.get(head)
            if alias and alias[0] == "symbol":
                src = self.modules.get(alias[1])
                if src and alias[2] in src.defs:
                    return src.defs[alias[2]]
            return None
        alias = mod.aliases.get(head)
        if alias and alias[0] == "module":
            modname = alias[1]
            rest = parts[1:]
            # allow package.submodule.func
            while rest and f"{modname}.{rest[0]}" in self.modules:
                modname = f"{modname}.{rest[0]}"
                rest = rest[1:]
            src = self.modules.get(modname)
            if src and len(rest) == 1 and rest[0] in src.defs:
                return src.defs[rest[0]]
            if src and len(rest) == 2 and rest[0] in src.class_methods:
                return src.class_methods[rest[0]].get(rest[1])
        if head in mod.classes and len(parts) == 2:
            return mod.class_methods.get(head, {}).get(parts[1])
        return None

    # -------------------------------------------------------------- cycles
    def _module_cycles(self) -> list[list[str]]:
        id_to_name = {m.node_id: n for n, m in self.modules.items()}
        adj: dict[str, set[str]] = {n: set() for n in self.modules}
        for e in self.graph.edges:
            if e.kind == EdgeKind.DEPENDS_ON and e.source in id_to_name and e.target in id_to_name:
                adj[id_to_name[e.source]].add(id_to_name[e.target])
        index = 0
        stack: list[str] = []
        on_stack: set[str] = set()
        idx: dict[str, int] = {}
        low: dict[str, int] = {}
        result: list[list[str]] = []

        def strong(v: str) -> None:
            nonlocal index
            idx[v] = low[v] = index
            index += 1
            stack.append(v)
            on_stack.add(v)
            for w in sorted(adj[v]):
                if w not in idx:
                    strong(w)
                    low[v] = min(low[v], low[w])
                elif w in on_stack:
                    low[v] = min(low[v], idx[w])
            if low[v] == idx[v]:
                comp = []
                while True:
                    w = stack.pop()
                    on_stack.discard(w)
                    comp.append(w)
                    if w == v:
                        break
                if len(comp) > 1 or v in adj[v]:
                    result.append(sorted(comp))

        for v in sorted(adj):
            if v not in idx:
                strong(v)
        return sorted(result)

    # -------------------------------------------------------------- utils
    @staticmethod
    def _assign_targets(stmt: ast.AST) -> list[str]:
        names: list[str] = []
        targets: list[ast.expr] = []
        if isinstance(stmt, ast.Assign):
            targets = list(stmt.targets)
        elif isinstance(stmt, ast.AnnAssign | ast.AugAssign):
            targets = [stmt.target]
        for t in targets:
            for n in ast.walk(t):
                if isinstance(n, ast.Name) and isinstance(n.ctx, ast.Store):
                    names.append(n.id)
        return names

    @staticmethod
    def _is_pydantic_model(stmt: ast.ClassDef) -> bool:
        return any((_dotted(b) or "").split(".")[-1] == "BaseModel" for b in stmt.bases)

    def _edge(self, kind: EdgeKind, source: str, target: str, node: ast.AST | None, file: str | None = None,
              discriminator: str = "", confidence: Confidence = Confidence.CONFIRMED,
              attrs: dict[str, Any] | None = None) -> None:
        rng = _rng(file, node) if (node is not None and file) else None
        if rng is None and file:
            rng = SourceRange(file=file, line=1)
        ver = self.graph.file_versions.get(file) if file else None
        eid = edge_id(kind, source, target, discriminator)
        if eid in self._edge_ids:
            return
        self._edge_ids.add(eid)
        self.graph.edges.append(UPGEdge(id=eid, kind=kind, source=source, target=target, range=rng,
                                        confidence=confidence, file_version=ver, attrs=attrs or {}))

    def _add_node(self, node: UPGNode) -> None:
        if node.id not in self._node_ids:
            self._node_ids.add(node.id)
            self.graph.nodes.append(node)


def _is_builtin(dotted: str) -> bool:
    import builtins

    head = dotted.split(".")[0]
    return hasattr(builtins, head) and "." not in dotted


def _cyclomatic(fn: ast.AST) -> int:
    score = 1
    for node in ast.walk(fn):
        if isinstance(node, ast.If | ast.For | ast.While | ast.IfExp | ast.ExceptHandler | ast.With
                      | ast.AsyncFor | ast.comprehension | ast.Assert):
            score += 1
        elif isinstance(node, ast.BoolOp):
            score += len(node.values) - 1
        elif isinstance(node, ast.Match):
            score += len(node.cases)
    return score


def analyze_project(files: dict[str, str], project_id: str = "default") -> AnalysisResult:
    return ProjectAnalyzer(project_id).analyze(files)


def analyze_code(code: str, filename: str = "main.py", project_id: str = "default") -> AnalysisResult:
    """Single-file convenience wrapper (legacy POST /api/analyze)."""
    return analyze_project({filename: code}, project_id)


def outline(result: AnalysisResult, path: str) -> list[dict[str, Any]]:
    """Symbols of a file for Code Studio navigation."""
    out = []
    for n in result.graph.nodes:
        if n.file == path and n.range and n.kind in (NodeKind.CLASS, NodeKind.FUNCTION, NodeKind.METHOD,
                                                     NodeKind.VARIABLE, NodeKind.API_ENDPOINT):
            out.append({"id": n.id, "kind": n.kind.value, "name": n.name, "qualname": n.qualname,
                        "line": n.range.line, "end_line": n.range.end_line})
    return sorted(out, key=lambda x: x["line"])
