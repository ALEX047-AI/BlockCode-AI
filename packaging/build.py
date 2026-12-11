"""Сборка настольного пакета BlockCode AI 2.0 через PyInstaller (Windows .exe и Linux).

Перед запуском: собран frontend (`npm run build` → frontend/dist) и установлен backend
(`pip install -e backend pyinstaller`). Если собран публичный сайт (`website/dist`, `npm run build` в website/),
он включается в пакет каталогом `site/` и раздаётся лаунчером по `/site/`.
Результат: dist/BlockCode-AI/ (onedir) и архив.
Использование: python packaging/build.py [--version 2.0.0-rc.1]
"""

from __future__ import annotations

import argparse
import platform
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--version", default="2.0.0-rc.1")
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
    print(" ".join(cmd))
    subprocess.run(cmd, check=True)
    system = {"Windows": "windows", "Linux": "linux", "Darwin": "macos"}.get(platform.system(), "other")
    archive = ROOT / "dist" / f"BlockCode-AI-{args.version}-{system}-x64"
    shutil.make_archive(str(archive), "zip", ROOT / "dist", "BlockCode-AI")
    print("Готово:", f"{archive}.zip")


if __name__ == "__main__":
    main()
