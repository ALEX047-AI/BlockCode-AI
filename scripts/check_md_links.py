#!/usr/bin/env python3
"""Проверка относительных ссылок в Markdown-документах репозитория.

Проверяются корневые *.md и все *.md в docs/ (а также пути, переданные аргументами).
Для каждой ссылки вида [текст](путь) или [текст](путь#якорь), кроме внешних (http:, https:, mailto: и т.п.),
проверяется, что файл или каталог существует. Якорь внутри Markdown-файла проверяется по заголовкам
(правила GitHub: нижний регистр, пробелы → «-», пунктуация удаляется).

Использование:  python scripts/check_md_links.py [файлы или каталоги…]
Код возврата: 0 — битых ссылок нет, 1 — есть.
"""

from __future__ import annotations

import re
import sys
import unicodedata
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
LINK = re.compile(r"(?<!\!)\[(?:[^\]\[]|\[[^\]]*\])*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
IMAGE = re.compile(r"!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
FENCE = re.compile(r"^\s*(```|~~~)")
HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.*?)\s*#*\s*$")
EXTERNAL = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.-]*:")


def _strip_code(text: str) -> list[tuple[int, str]]:
    """Строки документа без блоков кода и без inline-кода (там ссылки не проверяются)."""
    out: list[tuple[int, str]] = []
    in_fence = False
    for no, line in enumerate(text.splitlines(), 1):
        if FENCE.match(line):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        out.append((no, re.sub(r"`[^`]*`", "", line)))
    return out


def slug(heading: str) -> str:
    """Якорь заголовка по правилам GitHub."""
    text = re.sub(r"`|\*\*|__|\[([^\]]*)\]\([^)]*\)", r"\1", heading).strip().lower()
    chars = []
    for ch in text:
        cat = unicodedata.category(ch)
        if ch in "-_ " or cat[0] in "LN" or cat == "Mn":
            chars.append("-" if ch == " " else ch)
    return "".join(chars)


def anchors(path: Path, cache: dict[Path, set[str]]) -> set[str]:
    if path not in cache:
        seen: dict[str, int] = {}
        result: set[str] = set()
        for _, line in _strip_code(path.read_text(encoding="utf-8")):
            m = HEADING.match(line)
            if not m:
                continue
            base = slug(m.group(1))
            n = seen.get(base, 0)
            seen[base] = n + 1
            result.add(base if n == 0 else f"{base}-{n}")
        for m in re.finditer(r'<a\s+(?:name|id)="([^"]+)"', path.read_text(encoding="utf-8")):
            result.add(m.group(1))
        cache[path] = result
    return cache[path]


def check_file(md: Path, cache: dict[Path, set[str]]) -> list[str]:
    problems: list[str] = []
    for no, line in _strip_code(md.read_text(encoding="utf-8")):
        for rx in (LINK, IMAGE):
            for m in rx.finditer(line):
                target = m.group(1)
                if EXTERNAL.match(target) or target.startswith("//"):
                    continue
                path_part, _, anchor = target.partition("#")
                path_part = unquote(path_part.split("?", 1)[0])
                if path_part:
                    dest = (ROOT / path_part.lstrip("/")) if path_part.startswith("/") else (md.parent / path_part)
                else:
                    dest = md
                rel = md.relative_to(ROOT).as_posix()
                if not dest.exists():
                    problems.append(f"{rel}:{no}: нет файла «{target}»")
                    continue
                if anchor and dest.is_file() and dest.suffix.lower() == ".md":
                    if unquote(anchor).lower() not in anchors(dest, cache):
                        problems.append(f"{rel}:{no}: нет якоря «#{anchor}» в {dest.resolve().relative_to(ROOT).as_posix()}")
    return problems


def collect(args: list[str]) -> list[Path]:
    if not args:
        files = sorted(ROOT.glob("*.md")) + sorted((ROOT / "docs").rglob("*.md"))
    else:
        files = []
        for a in args:
            p = (ROOT / a) if not Path(a).is_absolute() else Path(a)
            files.extend(sorted(p.rglob("*.md")) if p.is_dir() else [p])
    skip = {"node_modules", ".venv", "dist", "build"}
    return [f.resolve() for f in files if not skip.intersection(f.parts)]


def main(argv: list[str]) -> int:
    files = collect(argv)
    cache: dict[Path, set[str]] = {}
    problems = [p for f in files for p in check_file(f, cache)]
    for p in problems:
        print(p)
    print(f"check_md_links: файлов {len(files)}, битых ссылок {len(problems)}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
