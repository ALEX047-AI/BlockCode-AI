"""BC-TC-056: экспортированный calc_web запускается в отдельном процессе и работает."""

from __future__ import annotations

import io
import json
import os
import socket
import subprocess
import sys
import time
import zipfile
from pathlib import Path

import httpx
import pytest

from blockcode.appbuilder.demo import demo_app_model
from blockcode.appbuilder.generate import export_zip
from blockcode.appbuilder.openapi import build_openapi


def _extract(tmp_path: Path) -> Path:
    zipfile.ZipFile(io.BytesIO(export_zip(demo_app_model()))).extractall(tmp_path)
    root = tmp_path / "calc_web"
    assert (root / "backend" / "main.py").is_file()
    return root


def _env(db: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if not k.upper().endswith("_PROXY")}
    env["APP_DB_PATH"] = str(db)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def test_exported_openapi_matches_model(tmp_path: Path) -> None:
    root = _extract(tmp_path)
    code = ("import json, main\n"
            "spec = main.app.openapi()\n"
            "print(json.dumps({p: sorted((m, op.get('operationId')) for m, op in ops.items())"
            " for p, ops in spec['paths'].items()}))\n")
    out = subprocess.run([sys.executable, "-c", code], cwd=root / "backend", env=_env(tmp_path / "o.db"),
                         capture_output=True, text=True, timeout=60)
    assert out.returncode == 0, out.stderr
    generated = {p: [tuple(x) for x in v] for p, v in json.loads(out.stdout.strip().splitlines()[-1]).items()}
    model_spec = build_openapi(demo_app_model())
    expected = {p: sorted((m, op["operationId"]) for m, op in ops.items()) for p, ops in model_spec["paths"].items()}
    assert generated == expected
    # openapi.json в архиве совпадает с моделью
    assert json.loads((root / "openapi.json").read_text(encoding="utf-8"))["paths"].keys() == model_spec["paths"].keys()


def test_bc_tc_056_exported_backend_runs_in_separate_process(tmp_path: Path) -> None:
    root = _extract(tmp_path)
    port = _free_port()
    proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(port)],
                            cwd=root / "backend", env=_env(tmp_path / "app.db"), stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True)
    base = f"http://127.0.0.1:{port}"
    try:
        with httpx.Client(base_url=base, timeout=5, trust_env=False) as c:
            deadline = time.monotonic() + 30
            while True:
                try:
                    health = c.get("/api/health")
                    break
                except httpx.TransportError:
                    if proc.poll() is not None or time.monotonic() > deadline:
                        out = proc.stdout.read() if proc.stdout else ""
                        pytest.fail(f"backend не запустился: {out[-2000:]}")
                    time.sleep(0.2)
            assert health.status_code == 200 and health.json() == {"status": "ok", "db": True}

            ok = c.post("/api/evaluate", json={"expression": "2 * (3 + 4)"})
            assert ok.status_code == 200
            rec = ok.json()
            assert rec["result"] == 14.0 and rec["error"] is None and rec["id"]
            div = c.post("/api/evaluate", json={"expression": "12 / (3 - 3)"}).json()
            assert div["result"] is None and "ноль" in div["error"]
            assert c.post("/api/evaluate", json={"expression": "   "}).status_code == 422
            assert c.post("/api/evaluate", json={}).status_code == 422
            assert c.post("/api/evaluate", json={"expression": "__import__('os')"}).json()["error"]

            hist = c.get("/api/history").json()
            assert len(hist) == 3 and {h["expression"] for h in hist} >= {"2 * (3 + 4)", "12 / (3 - 3)"}
            assert c.delete(f"/api/history/{rec['id']}").json() == {"deleted": True, "id": rec["id"]}
            assert c.delete(f"/api/history/{rec['id']}").status_code == 404
            assert rec["id"] not in {h["id"] for h in c.get("/api/history").json()}

            index = c.get("/")
            assert index.status_code == 200 and "bc-config" in index.text
            assert c.get("/app.js").status_code == 200
            live_paths = set(c.get("/openapi.json").json()["paths"])
            assert live_paths == set(build_openapi(demo_app_model())["paths"])
        assert (tmp_path / "app.db").is_file()
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(10)
        if proc.stdout:
            proc.stdout.close()
