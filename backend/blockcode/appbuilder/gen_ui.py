"""Генератор frontend: index.html, styles.css, app.js и самодостаточный HTML для preview.

Весь пользовательский текст экранируется (html.escape); конфигурация передаётся в JS как JSON внутри
``<script type="application/json">`` с экранированием ``<``, ``>``, ``&``; JS выводит данные только через
textContent (без innerHTML). Стили — белый список CSS-свойств и безопасных значений.
"""

from __future__ import annotations

import json
import re
from html import escape
from typing import Any

from .model import AppModel, Page, UiNode, walk_ui

ALLOWED_CSS = {
    "color", "background", "background-color", "padding", "padding-top", "padding-bottom", "padding-left",
    "padding-right", "margin", "margin-top", "margin-bottom", "margin-left", "margin-right", "gap", "display",
    "flex", "flex-direction", "flex-wrap", "align-items", "justify-content", "font-size", "font-weight",
    "font-family", "line-height", "text-align", "border", "border-radius", "border-color", "width", "max-width",
    "min-width", "height", "max-height", "min-height", "grid-template-columns", "opacity", "box-shadow",
    "letter-spacing", "white-space", "overflow",
}
_CSS_VALUE_RE = re.compile(r"^[#\w\s.,%()+\-/'\"]{0,200}$", re.UNICODE)
BREAKPOINTS = {"mobile": "(max-width: 640px)", "tablet": "(max-width: 1024px)", "desktop": "(min-width: 1025px)"}
_SAFE_SRC_RE = re.compile(r"^(https://[^\s\"'<>]+|data:image/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+|"
                          r"[A-Za-z0-9_\-./]+)$")


def css_prop(name: str) -> str:
    return re.sub(r"([A-Z])", lambda m: "-" + m.group(1).lower(), name).replace("_", "-").lower()


def safe_style(style: dict[str, Any]) -> list[str]:
    """Пары «свойство: значение» из белого списка; опасные значения отбрасываются."""
    out = []
    for key, value in style.items():
        prop = css_prop(str(key))
        if prop not in ALLOWED_CSS or not isinstance(value, str | int | float) or isinstance(value, bool):
            continue
        val = str(value).strip()
        low = val.lower()
        if not _CSS_VALUE_RE.match(val) or "url(" in low or "expression(" in low or "import" in low:
            continue
        out.append(f"{prop}: {val}")
    return out


def dom_id(node_id: str) -> str:
    return "bc-" + re.sub(r"[^A-Za-z0-9_-]", "_", node_id)


def _text(node: UiNode, key: str = "text", default: str = "") -> str:
    value = node.props.get(key, default)
    return escape(str(value if value is not None else ""), quote=True)


def _attr(name: str, value: Any) -> str:
    return f' {name}="{escape(str(value), quote=True)}"'


def _options(node: UiNode) -> list[tuple[str, str]]:
    out = []
    for opt in node.props.get("options") or []:
        if isinstance(opt, dict):
            out.append((str(opt.get("value", "")), str(opt.get("label", opt.get("value", "")))))
        else:
            out.append((str(opt), str(opt)))
    return out


def table_columns(node: UiNode) -> list[dict[str, str]]:
    cols = []
    for c in node.props.get("columns") or []:
        if isinstance(c, dict):
            field = str(c.get("field", ""))
            cols.append({"field": field, "label": str(c.get("label", field))})
        else:
            cols.append({"field": str(c), "label": str(c)})
    return cols


def render_node(node: UiNode, model: AppModel, depth: int = 0) -> str:
    pad = "  " * (depth + 3)
    base = _attr("id", dom_id(node.id)) + _attr("data-bc-id", node.id)
    cls = "bc-" + node.type.lower()
    if node.events:
        cls += " bc-interactive"
    children = "".join("\n" + render_node(ch, model, depth + 1) for ch in node.children)
    close = ("\n" + pad) if children else ""
    t = node.type
    label = node.props.get("label")
    label_html = f'<span class="bc-label">{_text(node, "label")}</span>' if label else ""
    if t == "Container":
        direction = "row" if node.props.get("direction") == "row" else "column"
        return f'{pad}<div{base} class="{cls} bc-{direction}">{children}{close}</div>'
    if t == "Text":
        role = node.props.get("role")
        extra = ' data-bc-role="error" role="alert" aria-live="polite"' if role == "error" else ""
        if role == "error":
            cls += " bc-alert"
        hidden = " hidden" if role == "error" and not node.props.get("text") else ""
        return f'{pad}<p{base} class="{cls}"{extra}{hidden}>{_text(node)}</p>'
    if t == "Heading":
        level = node.props.get("level", 1)
        level = level if isinstance(level, int) and 1 <= level <= 6 else 1
        return f'{pad}<h{level}{base} class="{cls}">{_text(node)}</h{level}>'
    if t == "Button":
        text = node.props.get("text", node.props.get("label", "Кнопка"))
        variant = "secondary" if node.props.get("variant") == "secondary" else "primary"
        return f'{pad}<button type="button"{base} class="{cls} bc-{variant}">{escape(str(text))}</button>'
    if t in ("Input", "Textarea", "Select"):
        name = str(node.props.get("name") or node.id)
        common = base + _attr("name", name) + _attr("data-field", name)
        if node.props.get("placeholder"):
            common += _attr("placeholder", node.props["placeholder"])
        if node.props.get("required"):
            common += " required"
        if t == "Input":
            itype = node.props.get("input_type", "text")
            itype = itype if itype in ("text", "number", "email", "password", "search", "tel", "url", "date") \
                else "text"
            value = _attr("value", node.props["value"]) if node.props.get("value") is not None else ""
            field = f'<input{common}{_attr("type", itype)}{value} class="{cls}">'
        elif t == "Textarea":
            rows = node.props.get("rows", 3)
            rows = rows if isinstance(rows, int) and 1 <= rows <= 50 else 3
            field = f'<textarea{common} rows="{rows}" class="{cls}">{_text(node, "value")}</textarea>'
        else:
            opts = "".join(f"<option{_attr('value', v)}>{escape(lbl)}</option>" for v, lbl in _options(node))
            field = f'<select{common} class="{cls}">{opts}</select>'
        return f'{pad}<label class="bc-field">{label_html}{field}</label>'
    if t == "Checkbox":
        name = str(node.props.get("name") or node.id)
        checked = " checked" if node.props.get("checked") else ""
        text = escape(str(node.props.get("label", node.props.get("text", ""))))
        return (f'{pad}<label class="bc-field bc-check"><input type="checkbox"{base}{_attr("name", name)}'
                f'{_attr("data-field", name)}{checked} class="{cls}"> <span>{text}</span></label>')
    if t == "Image":
        src = str(node.props.get("src", ""))
        src_attr = _attr("src", src) if _SAFE_SRC_RE.match(src) and not src.startswith("//") else ""
        return f'{pad}<img{base}{src_attr}{_attr("alt", node.props.get("alt", ""))} class="{cls}">'
    if t == "Card":
        title = f'\n{pad}  <h3 class="bc-card-title">{_text(node, "title")}</h3>' if node.props.get("title") else ""
        return f'{pad}<section{base} class="{cls}">{title}{children}{close}</section>'
    if t == "Table":
        head = "".join(f"<th>{escape(c['label'])}</th>" for c in table_columns(node))
        empty = escape(str(node.props.get("empty_text", "Нет данных")))
        return (f'{pad}<div class="bc-table-wrap"><table{base} class="{cls}"><thead><tr>{head}</tr></thead>'
                f'<tbody><tr class="bc-empty"><td colspan="{max(1, len(table_columns(node)))}">{empty}</td></tr>'
                f"</tbody></table></div>")
    if t == "Form":
        return f'{pad}<form{base} class="{cls}" novalidate>{children}{close}</form>'
    if t == "Navigation":
        links = node.props.get("links") or [{"label": p.name, "page": p.id} for p in model.ui.pages]
        items = []
        for link in links:
            if not isinstance(link, dict):
                continue
            page = model.page(str(link.get("page", "")))
            if page is None:
                continue
            items.append(f'<a href="#{escape(page.route, quote=True)}"{_attr("data-bc-nav", page.id)}>'
                         f'{escape(str(link.get("label", page.name)))}</a>')
        return f'{pad}<nav{base} class="{cls}">{"".join(items)}</nav>'
    return f"{pad}<!-- неподдерживаемый компонент -->"


def gen_css(model: AppModel) -> str:
    base = """/* Сгенерировано BlockCode App Builder */
:root { --bc-bg: #f7f7f9; --bc-fg: #1d1f24; --bc-accent: #3b5bdb; --bc-muted: #6b7280; --bc-err: #b42318; }
* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; background: var(--bc-bg);
  color: var(--bc-fg); line-height: 1.45; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px; }
.bc-page[hidden] { display: none; }
.bc-container { display: flex; gap: 12px; }
.bc-column { flex-direction: column; }
.bc-row { flex-direction: row; flex-wrap: wrap; align-items: center; }
.bc-card { background: #fff; border: 1px solid #e3e5ea; border-radius: 12px; padding: 16px; display: flex;
  flex-direction: column; gap: 12px; }
.bc-card-title { margin: 0; font-size: 1.05rem; }
.bc-field { display: flex; flex-direction: column; gap: 4px; }
.bc-check { flex-direction: row; align-items: center; }
.bc-label { font-size: .85rem; color: var(--bc-muted); }
.bc-input, .bc-textarea, .bc-select { font: inherit; padding: 8px 10px; border: 1px solid #cfd3da; border-radius: 8px;
  min-width: 0; width: 100%; }
.bc-button { font: inherit; padding: 8px 14px; border-radius: 8px; border: 1px solid var(--bc-accent);
  background: var(--bc-accent); color: #fff; cursor: pointer; min-height: 40px; }
.bc-button.bc-secondary { background: #fff; color: var(--bc-accent); }
.bc-button:focus-visible, .bc-input:focus-visible { outline: 2px solid var(--bc-accent); outline-offset: 2px; }
.bc-alert { color: var(--bc-err); background: #fef3f2; border: 1px solid #fecdca; border-radius: 8px;
  padding: 8px 12px; margin: 0; }
.bc-image { max-width: 100%; height: auto; }
.bc-table-wrap { overflow-x: auto; }
.bc-table { width: 100%; border-collapse: collapse; background: #fff; }
.bc-table th, .bc-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid #eceef2; }
.bc-empty td { color: var(--bc-muted); }
.bc-navigation { display: flex; gap: 12px; margin-bottom: 16px; }
.bc-navigation a { color: var(--bc-accent); text-decoration: none; }
.bc-navigation a[aria-current="page"] { font-weight: 600; text-decoration: underline; }
#bc-preview-panel { position: fixed; right: 8px; bottom: 8px; max-width: 360px; max-height: 40vh; overflow: auto;
  background: #111827; color: #e5e7eb; font: 12px/1.4 ui-monospace, monospace; padding: 8px 10px;
  border-radius: 8px; opacity: .95; }
#bc-preview-panel ol { margin: 4px 0 0; padding-left: 18px; }
@media (max-width: 640px) {
  main { padding: 12px 8px; }
  .bc-row { flex-direction: column; align-items: stretch; }
  .bc-button { width: 100%; }
  #bc-preview-panel { left: 8px; right: 8px; max-width: none; }
}
"""
    rules: list[str] = []
    media: dict[str, list[str]] = {}
    for page in model.ui.pages:
        for node in walk_ui(page.root):
            decl = safe_style(node.style)
            if decl:
                rules.append(f"#{dom_id(node.id)} {{ " + "; ".join(decl) + "; }")
            for bp, style in (node.responsive or {}).items():
                if bp in BREAKPOINTS and isinstance(style, dict):
                    d = safe_style(style)
                    if d:
                        media.setdefault(bp, []).append(f"  #{dom_id(node.id)} {{ " + "; ".join(d) + "; }")
    out = base + "\n/* Стили элементов */\n" + "\n".join(rules) + "\n"
    for bp, items in media.items():
        out += f"\n@media {BREAKPOINTS[bp]} {{\n" + "\n".join(items) + "\n}\n"
    return out


def app_config(model: AppModel, *, preview: bool, initial_page: str | None = None) -> dict[str, Any]:
    from .gen_backend import effective_routes

    events: dict[str, Any] = {}
    tables: dict[str, Any] = {}
    for page in model.ui.pages:
        for node in walk_ui(page.root):
            if "on_click" in node.events:
                events[node.id] = node.events["on_click"].model_dump(exclude_none=True)
            if node.type == "Table":
                tables[node.id] = table_columns(node)
    routes = {r.id: {"method": r.method, "path": r.path,
                     "params": [{"name": p.name, "location": p.location} for p in r.params]}
              for r in effective_routes(model)}
    first = initial_page if initial_page and model.page(initial_page) else (
        model.ui.pages[0].id if model.ui.pages else None)
    return {"app": model.name, "preview": preview, "initial_page": first,
            "pages": [{"id": p.id, "route": p.route, "name": p.name} for p in model.ui.pages],
            "routes": routes, "events": events, "tables": tables}


def json_for_script(data: Any) -> str:
    """JSON, безопасный внутри <script>: экранированы < > & и разделители строк."""
    text = json.dumps(data, ensure_ascii=False)
    return (text.replace("&", "\\u0026").replace("<", "\\u003c").replace(">", "\\u003e")
            .replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"))


APP_JS = r"""/* Сгенерировано BlockCode App Builder: runtime интерфейса (без внешних зависимостей). */
(function () {
  "use strict";
  var cfg = JSON.parse(document.getElementById("bc-config").textContent);

  function byId(id) { return id ? document.getElementById("bc-" + String(id).replace(/[^A-Za-z0-9_-]/g, "_")) : null; }

  function showPage(pageId, updateHash) {
    var pages = document.querySelectorAll("[data-bc-page]");
    var found = null;
    for (var i = 0; i < pages.length; i++) {
      var match = pages[i].getAttribute("data-bc-page") === pageId;
      pages[i].hidden = !match;
      if (match) { found = pages[i]; }
    }
    var links = document.querySelectorAll("[data-bc-nav]");
    for (var j = 0; j < links.length; j++) {
      if (links[j].getAttribute("data-bc-nav") === pageId) { links[j].setAttribute("aria-current", "page"); }
      else { links[j].removeAttribute("aria-current"); }
    }
    if (found && updateHash && !cfg.preview) { location.hash = found.getAttribute("data-bc-route"); }
  }

  function pageByRoute(route) {
    for (var i = 0; i < cfg.pages.length; i++) { if (cfg.pages[i].route === route) { return cfg.pages[i].id; } }
    return cfg.initial_page;
  }

  function collectFields(scope) {
    var data = {};
    var els = (scope || document).querySelectorAll("[data-field]");
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      var name = el.getAttribute("data-field");
      if (el.type === "checkbox") { data[name] = el.checked; }
      else if (el.type === "number") { data[name] = el.value === "" ? null : Number(el.value); }
      else { data[name] = el.value; }
    }
    return data;
  }

  function buildRequest(route, fields) {
    var used = {};
    var path = route.path.replace(/\{([a-z_][a-z0-9_]*)\}/g, function (m, name) {
      used[name] = true;
      return encodeURIComponent(fields[name] == null ? "" : String(fields[name]));
    });
    var query = [];
    for (var i = 0; i < route.params.length; i++) {
      var p = route.params[i];
      if (p.location === "query") {
        used[p.name] = true;
        if (fields[p.name] != null && fields[p.name] !== "") {
          query.push(encodeURIComponent(p.name) + "=" + encodeURIComponent(String(fields[p.name])));
        }
      }
    }
    var body = null;
    if (route.method !== "GET" && route.method !== "DELETE") {
      body = {};
      for (var k in fields) { if (Object.prototype.hasOwnProperty.call(fields, k) && !used[k]) { body[k] = fields[k]; } }
    }
    return { url: path + (query.length ? "?" + query.join("&") : ""), body: body };
  }

  function formatValue(fmt, data) {
    if (!fmt) { return typeof data === "string" ? data : JSON.stringify(data, null, 2); }
    return fmt.replace(/\{([A-Za-z0-9_]+)\}/g, function (m, key) {
      return data && data[key] != null ? String(data[key]) : "";
    });
  }

  function renderTable(table, rows) {
    var cols = cfg.tables[table.getAttribute("data-bc-id")] || [];
    var tbody = table.tBodies[0];
    while (tbody.firstChild) { tbody.removeChild(tbody.firstChild); }
    if (!rows.length) {
      var tr0 = document.createElement("tr"); var td0 = document.createElement("td");
      td0.colSpan = Math.max(1, cols.length); td0.textContent = "Нет данных"; tr0.className = "bc-empty";
      tr0.appendChild(td0); tbody.appendChild(tr0); return;
    }
    for (var i = 0; i < rows.length; i++) {
      var tr = document.createElement("tr");
      for (var j = 0; j < cols.length; j++) {
        var td = document.createElement("td");
        var v = rows[i] ? rows[i][cols[j].field] : null;
        td.textContent = v == null ? "" : String(v);
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }
  }

  function renderResult(targetId, data, ev) {
    var el = byId(targetId);
    if (!el) { return; }
    if (el.tagName === "TABLE") { renderTable(el, Array.isArray(data) ? data : [data]); }
    else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") { el.value = formatValue(ev.format, data); }
    else { el.textContent = formatValue(ev.format, data); el.hidden = false; }
  }

  function errorBox(scope) {
    var box = (scope || document).querySelector("[data-bc-role=error]");
    if (!box && scope && scope.tagName === "FORM") {
      var page = scope.closest("[data-bc-page]");
      box = (page || document).querySelector("[data-bc-role=error]");
    }
    return box;
  }
  function showError(scope, message) {
    var box = errorBox(scope);
    if (box) { box.textContent = message; box.hidden = false; }
  }
  function clearError(scope) {
    var box = errorBox(scope);
    if (box) { box.textContent = ""; box.hidden = true; }
  }

  function logPreview(text) {
    var list = document.getElementById("bc-preview-log");
    if (!list) { return; }
    var li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  }

  function callApi(ev, source) {
    var route = cfg.routes[ev.route_id];
    if (!route) { return; }
    // Поля собираются из ближайшей формы (Form), иначе — со всей страницы.
    var scope = source.closest("form") || source.closest("[data-bc-page]") || document;
    var req = buildRequest(route, collectFields(scope));
    if (cfg.preview) {
      // Preview не обращается к сети: backend не запущен, показываем честную запись в журнале.
      logPreview("backend превью не запущен; запрос: " + route.method + " " + req.url
        + (req.body ? " " + JSON.stringify(req.body) : ""));
      showError(scope, "Backend превью не запущен: запрос " + route.method + " " + route.path + " не отправлен.");
      return;
    }
    var opts = { method: route.method, headers: { "Accept": "application/json" } };
    if (req.body) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(req.body); }
    fetch(req.url, opts).then(function (resp) {
      return resp.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (!resp.ok) {
          var detail = data && data.detail != null ? data.detail : "HTTP " + resp.status;
          showError(scope, typeof detail === "string" ? detail : JSON.stringify(detail));
          return;
        }
        clearError(scope);
        renderResult(ev.target, data, ev);
        if (data && typeof data.error === "string" && data.error) { showError(scope, data.error); }
      });
    }).catch(function (err) { showError(scope, "Сервер недоступен: " + err.message); });
  }

  function setText(ev) {
    var el = byId(ev.target);
    if (!el) { return; }
    var value = ev.value == null ? "" : String(ev.value);
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") { el.value = ev.append ? el.value + value : value; }
    else { el.textContent = ev.append ? el.textContent + value : value; }
  }

  document.addEventListener("click", function (e) {
    var nav = e.target.closest ? e.target.closest("[data-bc-nav]") : null;
    if (nav) { e.preventDefault(); showPage(nav.getAttribute("data-bc-nav"), true); return; }
    var el = e.target.closest ? e.target.closest("[data-bc-id]") : null;
    while (el) {
      var ev = cfg.events[el.getAttribute("data-bc-id")];
      if (ev) {
        e.preventDefault();
        if (ev.action === "call_api") { callApi(ev, el); }
        else if (ev.action === "navigate") { showPage(ev.target, true); }
        else if (ev.action === "set_text") { setText(ev); }
        return;
      }
      el = el.parentElement ? el.parentElement.closest("[data-bc-id]") : null;
    }
  });
  document.addEventListener("submit", function (e) { e.preventDefault(); });
  if (!cfg.preview) {
    window.addEventListener("hashchange", function () { showPage(pageByRoute(location.hash.slice(1) || "/"), false); });
    showPage(location.hash ? pageByRoute(location.hash.slice(1)) : cfg.initial_page, false);
  } else {
    showPage(cfg.initial_page, false);
  }
})();
"""


def _pages_html(model: AppModel) -> str:
    out = []
    for page in model.ui.pages:
        out.append(f'    <section class="bc-page"{_attr("data-bc-page", page.id)}{_attr("data-bc-route", page.route)}'
                   f'{_attr("aria-label", page.name)} hidden>\n{render_node(page.root, model)}\n    </section>')
    return "\n".join(out)


def _page_for(model: AppModel, page_id: str | None) -> Page | None:
    return model.page(page_id) if page_id else (model.ui.pages[0] if model.ui.pages else None)


def gen_index_html(model: AppModel) -> str:
    cfg = json_for_script(app_config(model, preview=False))
    return f"""<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(model.name)}</title>
  <link rel="stylesheet" href="styles.css">
</head>
<body>
  <main>
{_pages_html(model)}
  </main>
  <script type="application/json" id="bc-config">{cfg}</script>
  <script src="app.js"></script>
</body>
</html>
"""


PREVIEW_CSP = ("default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: https:; "
               "connect-src 'none'; form-action 'none'; base-uri 'none'")


def gen_preview_html(model: AppModel, page_id: str | None = None) -> str:
    """Самодостаточный HTML для <iframe sandbox="allow-scripts" srcdoc> (без allow-same-origin).

    Не использует localStorage/cookies/parent; сеть запрещена CSP (connect-src 'none'), вызовы API
    записываются в журнал запросов превью.
    """
    page = _page_for(model, page_id)
    cfg = json_for_script(app_config(model, preview=True, initial_page=page.id if page else None))
    css = gen_css(model).replace("</", "<\\/")
    js = APP_JS.replace("</", "<\\/")
    return f"""<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="{PREVIEW_CSP}">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{escape(model.name)} — preview</title>
  <style>{css}</style>
</head>
<body>
  <main>
{_pages_html(model)}
  </main>
  <aside id="bc-preview-panel" aria-label="Журнал запросов превью">
    <strong>Журнал запросов (preview)</strong>
    <div>Backend превью не запущен — запросы не отправляются в сеть.</div>
    <ol id="bc-preview-log"></ol>
  </aside>
  <script type="application/json" id="bc-config">{cfg}</script>
  <script>{js}</script>
</body>
</html>
"""
