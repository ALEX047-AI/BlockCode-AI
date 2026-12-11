#!/usr/bin/env python3
"""Сведения о сторонних компонентах BlockCode AI: THIRD_PARTY_NOTICES.md и docs/LEGAL/DEPENDENCIES.csv.

Источники (только фактически установленные пакеты, без догадок):
* frontend — production-зависимости из frontend/package-lock.json (записи без признака dev),
  метаданные и тексты лицензий — из frontend/node_modules (нужен `npm ci`);
* backend — пакеты из backend/requirements.lock, метаданные и файлы лицензий — из окружения Python,
  указанного в --python (по умолчанию .venv; нужен `scripts/install.sh`).

Сведения о copyright берутся из текстов лицензий (строки «Copyright …», «(c) …», «©»); если их нет —
из поля author/Author пакета, с пометкой. Ничего не дописывается вручную.

Использование:  python scripts/third_party_notices.py [--python .venv/bin/python] [--check]
--check — не записывать файлы, а сравнить с текущими (код возврата 1 при расхождении).
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FRONTEND = ROOT / "frontend"
NOTICES = ROOT / "THIRD_PARTY_NOTICES.md"
CSV_PATH = ROOT / "docs" / "LEGAL" / "DEPENDENCIES.csv"

LICENSE_FILE = re.compile(r"^(licen[cs]e|copying|notice|copyright|authors?)([._-].*)?$", re.I)
COPYRIGHT = re.compile(r"^\s*(?:[-*#/;]\s*)?(copyright\b|\(c\)\s|©)", re.I)
COPYRIGHT_TEMPLATE = re.compile(r"\[yyyy\]|<year>|\{yyyy\}|\[name of copyright owner\]|copyright notice|"
                                r"copyright holders?\b|copyright license|copyright owner|copyright law|copyright statement",
                                re.I)

# Пакеты, которые есть среди production-зависимостей, но не попадают в сборку для браузера:
# jsdom и его зависимости нужны Blockly только при запуске в Node.js (в package.json Blockly поле
# "browser" исключает jsdom). Проверка: в frontend/dist нет кода jsdom.
NODE_ONLY = {
    "jsdom", "@exodus/bytes", "cookie", "data-urls", "decimal.js", "entities", "html-encoding-sniffer",
    "is-potential-custom-element-name", "lru-cache", "parse5", "parse5-parser-stream", "punycode", "saxes",
    "set-cookie-parser", "tldts", "tldts-core", "tough-cookie", "tr46", "undici", "w3c-xmlserializer",
    "webidl-conversions", "whatwg-mimetype", "whatwg-url", "xml-name-validator", "xmlchars",
}
# Пакеты только с типами TypeScript (в сборку не попадают).
TYPES_ONLY_PREFIX = "@types/"


@dataclass
class Component:
    ecosystem: str
    name: str
    version: str
    license: str
    direct: bool
    homepage: str
    author: str
    shipped: str
    texts: list[tuple[str, str]] = field(default_factory=list)

    @property
    def copyrights(self) -> list[str]:
        seen: list[str] = []
        for _, text in self.texts:
            for line in text.splitlines():
                if COPYRIGHT.match(line) and not COPYRIGHT_TEMPLATE.search(line):
                    clean = re.sub(r"^\s*(?:[-*#/;]\s*)?", "", line).strip()
                    if clean and clean not in seen and len(clean) < 300:
                        seen.append(clean)
        return seen

    def copyright_summary(self) -> str:
        found = self.copyrights
        if found:
            return "; ".join(found[:3]) + (" …" if len(found) > 3 else "")
        if self.author:
            return f"(в тексте лицензии нет строки Copyright; автор по метаданным: {self.author})"
        return "(в пакете нет строки Copyright и сведений об авторе)"


def _person(value: object) -> str:
    if isinstance(value, dict):
        return str(value.get("name", "")).strip()
    return re.sub(r"\s*[<(].*$", "", str(value or "")).strip()


def _url(value: object) -> str:
    if isinstance(value, dict):
        value = value.get("url", "")
    text = str(value or "")
    text = re.sub(r"^git\+", "", text)
    text = re.sub(r"\.git$", "", text)
    return text.replace("git://", "https://").replace("ssh://git@", "https://")


def frontend_components() -> list[Component]:
    lock = json.loads((FRONTEND / "package-lock.json").read_text(encoding="utf-8"))
    root_pkg = json.loads((FRONTEND / "package.json").read_text(encoding="utf-8"))
    direct = set(root_pkg.get("dependencies", {}))
    out: list[Component] = []
    for key, meta in sorted(lock["packages"].items()):
        if not key or meta.get("dev") or meta.get("devOptional"):
            continue
        pkg_dir = FRONTEND / key
        pj = pkg_dir / "package.json"
        if not pj.is_file():
            if meta.get("optional"):
                continue
            raise SystemExit(f"Нет {pj}: выполните npm ci в frontend")
        pkg = json.loads(pj.read_text(encoding="utf-8"))
        name = pkg["name"]
        if name in NODE_ONLY:
            shipped = "нет (только Node.js, зависимость Blockly)"
        elif name.startswith(TYPES_ONLY_PREFIX):
            shipped = "нет (только типы TypeScript)"
        else:
            shipped = "да (веб-интерфейс: браузер, desktop, Docker)"
        texts = [(f.name, f.read_text(encoding="utf-8", errors="replace"))
                 for f in sorted(pkg_dir.iterdir()) if f.is_file() and LICENSE_FILE.match(f.name)]
        out.append(Component(
            ecosystem="npm", name=name, version=pkg["version"],
            license=str(pkg.get("license") or meta.get("license") or "НЕ УКАЗАНА"),
            direct=name in direct, homepage=_url(pkg.get("homepage") or pkg.get("repository")),
            author=_person(pkg.get("author")), shipped=shipped, texts=texts,
        ))
    return out


_PY_DUMP = r"""
import importlib.metadata as md, json, sys
names = json.loads(sys.argv[1])
out = []
for n in names:
    d = md.distribution(n)
    m = d.metadata
    files = []
    for f in d.files or []:
        base = f.name
        if any(base.lower().startswith(p) for p in ("license", "licence", "copying", "notice", "authors")) \
                and ".dist-info" in str(f):
            try:
                files.append([str(f), f.read_text(encoding="utf-8")])
            except (OSError, UnicodeDecodeError):
                pass
    urls = m.get_all("Project-URL") or []
    out.append({"name": m["Name"], "version": d.version, "license": m.get("License-Expression") or "",
                "license_field": m.get("License") or "",
                "classifiers": [c for c in (m.get_all("Classifier") or []) if c.startswith("License ::")],
                "author": m.get("Author") or m.get("Author-email") or m.get("Maintainer") or "",
                "home": m.get("Home-page") or (urls[0].split(",", 1)[-1].strip() if urls else ""),
                "files": files})
print(json.dumps(out))
"""

_CLASSIFIER_SPDX = {
    "MIT License": "MIT", "BSD License": "BSD", "Apache Software License": "Apache-2.0",
    "Mozilla Public License 2.0 (MPL 2.0)": "MPL-2.0", "Python Software Foundation License": "PSF-2.0",
    "MIT No Attribution License (MIT-0)": "MIT-0",
}


def backend_components(python: str) -> list[Component]:
    names = []
    for line in (ROOT / "backend" / "requirements.lock").read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line and not line.startswith("-"):
            names.append(re.split(r"[=<>!~;\s]", line, maxsplit=1)[0])
    raw = subprocess.run([python, "-c", _PY_DUMP, json.dumps(names)], check=True, capture_output=True,
                         text=True, encoding="utf-8").stdout
    direct = {"fastapi", "uvicorn", "pydantic", "httpx", "cryptography"}
    out: list[Component] = []
    for d in json.loads(raw):
        lic = d["license"]
        if not lic:
            field_value = d["license_field"].strip()
            if field_value and "\n" not in field_value and len(field_value) < 60:
                lic = field_value
            else:
                mapped = [_CLASSIFIER_SPDX.get(c.split("::")[-1].strip(), c.split("::")[-1].strip())
                          for c in d["classifiers"]]
                lic = " OR ".join(mapped) or "НЕ УКАЗАНА"
        texts = [(Path(p).name if "licenses/" not in p else p.split("licenses/", 1)[1], t) for p, t in d["files"]]
        out.append(Component(
            ecosystem="PyPI", name=d["name"], version=d["version"], license=lic,
            direct=d["name"].lower() in direct, homepage=d["home"], author=_person(d["author"]),
            shipped="да (backend: desktop-сборка, Docker, установка из исходников)", texts=texts,
        ))
    return sorted(out, key=lambda c: c.name.lower())


def render_csv(components: list[Component]) -> str:
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(["ecosystem", "name", "version", "license", "direct", "distributed", "copyright", "source"])
    for c in components:
        w.writerow([c.ecosystem, c.name, c.version, c.license, "yes" if c.direct else "no", c.shipped,
                    c.copyright_summary(), c.homepage])
    return buf.getvalue()


HEADER = """# Сведения о стороннем программном обеспечении (THIRD_PARTY_NOTICES)

BlockCode AI (Sukharev Engineering Lab) использует компоненты с открытым исходным кодом, перечисленные ниже.
Каждый компонент распространяется на условиях своей лицензии; права на компоненты принадлежат их
правообладателям. Лицензия самого BlockCode AI владельцем ещё не выбрана, и этот документ её не задаёт.

Файл создаётся скриптом `scripts/third_party_notices.py` по установленным пакетам
(`frontend/package-lock.json` + `frontend/node_modules`, `backend/requirements.lock` + окружение Python).
Машиночитаемые сведения: [docs/LEGAL/DEPENDENCIES.csv](docs/LEGAL/DEPENDENCIES.csv), SBOM CycloneDX —
[docs/LEGAL/sbom/](docs/LEGAL/sbom/). Шрифты, иконки и изображения — [docs/LEGAL/ASSETS.md](docs/LEGAL/ASSETS.md).

## Компоненты, которые входят в состав сборок, но не являются пакетами npm/PyPI

| Компонент | Где | Лицензия | Примечание |
|---|---|---|---|
| CPython 3.12 (интерпретатор и стандартная библиотека) | desktop-сборка (PyInstaller), Docker-образ | PSF-2.0 | Включает SQLite (public domain), zlib (Zlib), expat (MIT), libffi (MIT), OpenSSL (Apache-2.0), libmpdec (BSD-2-Clause). Тексты: файл `LICENSE.txt` дистрибутива Python, https://docs.python.org/3/license.html |
| PyInstaller: bootloader и модули загрузчика | desktop-сборка | GPL-2.0-or-later с исключением Bootloader Exception; runtime hooks — Apache-2.0 | Copyright (c) 2010-2023, PyInstaller Development Team; Copyright (c) 2005-2009, Giovanni Bajo. Исключение разрешает встраивать bootloader в программы и распространять их без ограничений GPL. https://github.com/pyinstaller/pyinstaller/blob/develop/COPYING.txt |
| Inno Setup 6 | установщик Windows (код программы установки) | лицензия Inno Setup | Copyright (C) 1997-2026 Jordan Russell; Portions Copyright (C) 2000-2026 Martijn Laan. Лицензия разрешает использование, в том числе коммерческое, при сохранении уведомлений об авторских правах. https://jrsoftware.org/files/is/license.txt |
| OpenSSL (в колесе `cryptography`) | backend | Apache-2.0 | поставляется в составе колеса `cryptography` |
| Ресурсы Blockly (`frontend/public/blockly-media`) | веб-интерфейс | Apache-2.0 | копия каталога `media` пакета `blockly`, см. ниже раздел blockly |

## Лицензии с особыми условиями

* **elkjs** — `EPL-2.0 OR GPL-3.0-or-later`; BlockCode AI использует его на условиях **EPL-2.0**. Пакет
  распространяется без изменений, исходный код доступен по адресу пакета (см. таблицу). EPL-2.0 —
  слабое копилефт: обязательства касаются только изменений в самом elkjs.
* **dompurify** — `MPL-2.0 OR Apache-2.0`; используется на условиях **Apache-2.0** (без изменений).
* **certifi** — `MPL-2.0` (файл-уровневое копилефт): пакет используется без изменений, исходный код —
  https://github.com/certifi/python-certifi.
* **@fontsource/ibm-plex-sans**, **@fontsource/jetbrains-mono** — SIL Open Font License 1.1: шрифты
  распространяются без изменений, вместе с текстом лицензии, отдельно не продаются.
* Пакеты, помеченные «только Node.js», входят в дерево production-зависимостей npm (их требует Blockly
  при работе вне браузера), но в собранный веб-интерфейс не попадают.

"""


def render_notices(front: list[Component], back: list[Component]) -> str:
    parts = [HEADER]
    for title, comps in (("Frontend (npm)", front), ("Backend (PyPI)", back)):
        parts.append(f"## {title}: перечень\n\n| Пакет | Версия | Лицензия | Входит в сборку | Copyright |\n"
                     "|---|---|---|---|---|\n")
        for c in comps:
            cr = c.copyright_summary().replace("|", "\\|")
            parts.append(f"| {c.name} | {c.version} | {c.license} | {c.shipped} | {cr} |\n")
        parts.append("\n")
    parts.append("## Тексты лицензий\n\nТексты приведены по файлам, поставляемым в составе каждого пакета.\n\n")
    for c in front + back:
        parts.append(f"### {c.ecosystem}: {c.name} {c.version}\n\nЛицензия: {c.license}. Источник: {c.homepage or '—'}\n\n")
        if not c.texts:
            parts.append("_Файл лицензии в пакете отсутствует; действует лицензия, указанная в метаданных пакета._\n\n")
        for fname, text in c.texts:
            body = text.replace("\r\n", "\n").strip("\n")
            fence = "````" if "```" in body else "```"
            parts.append(f"{fname}:\n\n{fence}text\n{body}\n{fence}\n\n")
    return "".join(parts).rstrip("\n") + "\n"


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    default_py = ROOT / ".venv" / ("Scripts/python.exe" if sys.platform == "win32" else "bin/python")
    ap.add_argument("--python", default=str(default_py))
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()
    front = frontend_components()
    back = backend_components(args.python)
    unknown = [c.name for c in front + back if c.license == "НЕ УКАЗАНА"]
    outputs = {NOTICES: render_notices(front, back), CSV_PATH: render_csv(front + back)}
    if args.check:
        stale = [p for p, text in outputs.items() if not p.is_file() or p.read_text(encoding="utf-8") != text]
        for p in stale:
            print(f"устарел: {p.relative_to(ROOT).as_posix()}")
        return 1 if stale else 0
    for path, text in outputs.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8", newline="\n")
    print(f"frontend: {len(front)} пакетов, backend: {len(back)} пакетов; без лицензии: {unknown or 'нет'}")
    return 1 if unknown else 0


if __name__ == "__main__":
    sys.exit(main())
