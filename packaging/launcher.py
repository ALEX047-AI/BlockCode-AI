"""Точка входа настольной сборки BlockCode AI 2.0 (Windows .exe / Linux).

Запускает backend на 127.0.0.1 и раздаёт собранный frontend из каталога `web/` рядом с
исполняемым файлом (IDE — по `/`), а если в сборку включён публичный сайт — каталог `site/`
(по `/site/`, Developer Center — `/site/docs/`), затем открывает браузер. Данные — в %USERPROFILE%\\.blockcode (или
BLOCKCODE_DATA_DIR). Сеть наружу не открывается: только loopback.
"""

from __future__ import annotations

import argparse
import multiprocessing
import os
import socket
import sys
import threading
import time
import webbrowser
from pathlib import Path


def _base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(getattr(sys, "_MEIPASS", Path(sys.executable).parent))
    return Path(__file__).resolve().parent.parent / "frontend"


def _site_dir() -> Path:
    """Сборка сайта: `site/` в пакете или `website/dist` в репозитории (может отсутствовать)."""
    if getattr(sys, "frozen", False):
        return _base_dir() / "site"
    return Path(__file__).resolve().parent.parent / "website" / "dist"


def _free_port(preferred: int) -> int:
    with socket.socket() as s:
        try:
            s.bind(("127.0.0.1", preferred))
            return preferred
        except OSError:
            s.bind(("127.0.0.1", 0))
            return int(s.getsockname()[1])


def main() -> None:
    multiprocessing.freeze_support()  # песочница исполнения использует spawn
    parser = argparse.ArgumentParser(prog="BlockCode-AI")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--self-test", action="store_true",
                        help="запустить, проверить /api/health и index.html, завершиться")
    args = parser.parse_args()

    web = _base_dir() / ("web" if getattr(sys, "frozen", False) else "dist")
    os.environ.setdefault("BLOCKCODE_STATIC_DIR", str(web))
    site = _site_dir()
    has_site = (site / "index.html").is_file()
    if has_site:
        os.environ.setdefault("BLOCKCODE_SITE_DIR", str(site))
    port = _free_port(args.port)
    os.environ["BLOCKCODE_PORT"] = str(port)

    import uvicorn

    from blockcode.api.app import create_app

    app = create_app()
    url = f"http://127.0.0.1:{port}/"
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)

    if args.self_test:
        import urllib.request

        th = threading.Thread(target=server.run, daemon=True)
        th.start()
        for _ in range(100):
            if server.started:
                break
            time.sleep(0.1)
        health = urllib.request.urlopen(url + "api/health", timeout=10).read().decode()
        page = urllib.request.urlopen(url, timeout=10).read().decode()
        ok = '"status":"ok"' in health.replace(" ", "") and "<div id=\"root\">" in page
        site_note = "site: нет в сборке"
        if has_site and os.environ.get("BLOCKCODE_SITE_DIR") == str(site):
            site_page = urllib.request.urlopen(url + "site/docs/", timeout=10).read().decode()
            site_ok = "Developer Center" in site_page
            ok = ok and site_ok
            site_note = "site: OK" if site_ok else "site: FAILED"
        print("SELF-TEST", "OK" if ok else "FAILED", site_note, health)
        server.should_exit = True
        th.join(timeout=10)
        sys.exit(0 if ok else 1)

    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    print(f"BlockCode AI 2.0: {url}  (Ctrl+C — остановить)")
    server.run()


if __name__ == "__main__":
    main()
