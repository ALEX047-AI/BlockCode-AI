"""Сборка настольного пакета BlockCode AI 2.0 через PyInstaller (Windows .exe и Linux).

Перед запуском: собран frontend (`npm run build` → frontend/dist) и установлен backend
(`pip install -e backend pyinstaller`). Если собран публичный сайт (`website/dist`, `npm run build` в website/),
он включается в пакет каталогом `site/` и раздаётся лаунчером по `/site/`.
Результат: dist/BlockCode-AI/ (onedir) и архив.
Использование: python packaging/build.py [--version 2.0.0-rc.3]
"""

from __future__ import annotations

import argparse
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Сведения о стороннем ПО кладутся рядом с исполняемым файлом (и попадают в установщик Windows).
NOTICES = ROOT / "THIRD_PARTY_NOTICES.md"

PRODUCT = "BlockCode AI"
COMPANY = "Sukharev Engineering Lab"
DESCRIPTION = "BlockCode AI — веб-IDE (локальный сервер и интерфейс)"


def _numeric_version(version: str) -> tuple[int, int, int, int]:
    """2.0.0-rc.1 → (2, 0, 0, 1); 2.0.0 → (2, 0, 0, 0). Четвёртое число — номер предварительной версии."""
    m = re.match(r"^(\d+)\.(\d+)\.(\d+)(?:[-.]?[a-z]+\.?(\d+))?", version)
    if not m:
        sys.exit(f"Неверная версия: {version}")
    major, minor, patch, pre = m.groups()
    return int(major), int(minor), int(patch), int(pre or 0)


def write_version_file(version: str, path: Path) -> Path:
    """Файл сведений о версии Windows (VERSIONINFO) для PyInstaller --version-file."""
    nums = _numeric_version(version)
    exe = "BlockCode-AI.exe"
    fields = {
        "CompanyName": COMPANY, "FileDescription": DESCRIPTION, "FileVersion": version,
        "InternalName": "BlockCode-AI", "OriginalFilename": exe, "ProductName": PRODUCT,
        "ProductVersion": version, "LegalCopyright": f"© Александр Сухарев, {COMPANY}",
    }
    strings = ",\n".join(f"          StringStruct({k!r}, {v!r})" for k, v in fields.items())
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "# Создано packaging/build.py\n"
        "VSVersionInfo(\n"
        f"  ffi=FixedFileInfo(filevers={nums}, prodvers={nums}, mask=0x3f, flags=0x0, OS=0x40004,\n"
        "                    fileType=0x1, subtype=0x0, date=(0, 0)),\n"
        "  kids=[\n"
        "    StringFileInfo([StringTable('041904B0', [\n"
        f"{strings}\n"
        "    ])]),\n"
        "    VarFileInfo([VarStruct('Translation', [0x0419, 1200])])\n"
        "  ]\n"
        ")\n",
        encoding="utf-8",
    )
    return path


def identity_args(version: str) -> list[str]:
    """Сведения о продукте в исполняемом файле Windows (на других ОС PyInstaller их не использует)."""
    if platform.system() != "Windows":
        return []
    return ["--version-file", str(write_version_file(version, ROOT / "build" / "version_info.txt"))]


ICON = ROOT / "frontend" / "public" / "icons" / "icon-512.png"


def platform_args() -> list[str]:
    """Windows: окно программы без консоли (pywebview + WebView2) и значок; PNG переводит в ICO Pillow."""
    if platform.system() != "Windows":
        return []
    out = ["--windowed", "--icon", str(ICON)]
    try:
        import webview  # noqa: F401
    except ImportError:
        print("pywebview не установлен — сборка без окна программы (IDE откроется в браузере)")
        return out
    return out + ["--collect-submodules", "webview", "--hidden-import", "clr"]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", default="2.0.0-rc.3")
    args = ap.parse_args()
    web = ROOT / "frontend" / "dist"
    if not (web / "index.html").is_file():
        sys.exit("frontend/dist не найден: сначала выполните npm run build")
    sep = ";" if platform.system() == "Windows" else ":"
    site = ROOT / "website" / "dist"
    site_data: list[str] = []
    if (site / "index.html").is_file():
        site_data = ["--add-data", f"{site}{sep}site"]
        print("Сайт включён в сборку:", site)
    else:
        print("Сайт не собран (website/dist) — пакет без /site/")
    cmd = [
        sys.executable, "-m", "PyInstaller", "--noconfirm", "--clean", "--onedir",
        "--name", "BlockCode-AI",
        "--distpath", str(ROOT / "dist"), "--workpath", str(ROOT / "build" / "pyinstaller"),
        "--specpath", str(ROOT / "build"),
        "--paths", str(ROOT / "backend"),
        "--collect-submodules", "blockcode", "--collect-data", "blockcode",
        "--collect-submodules", "uvicorn",
        # Argon2id для облачного режима (accounts/passwords.py): привязки на cffi
        "--collect-submodules", "argon2", "--collect-submodules", "_argon2_cffi_bindings",
        "--hidden-import", "_cffi_backend",
        "--add-data", f"{web}{sep}web",
        *site_data,
        str(ROOT / "packaging" / "launcher.py"),
    ]
    cmd[-1:-1] = identity_args(args.version) + platform_args()
    print(" ".join(cmd))
    subprocess.run(cmd, check=True)
    if not NOTICES.is_file():
        sys.exit("THIRD_PARTY_NOTICES.md не найден: создайте его scripts/third_party_notices.py")
    shutil.copy2(NOTICES, ROOT / "dist" / "BlockCode-AI" / NOTICES.name)
    system = {"Windows": "windows", "Linux": "linux", "Darwin": "macos"}.get(platform.system(), "other")
    archive = ROOT / "dist" / f"BlockCode-AI-{args.version}-{system}-x64"
    shutil.make_archive(str(archive), "zip", ROOT / "dist", "BlockCode-AI")
    print("Готово:", f"{archive}.zip")


if __name__ == "__main__":
    main()
