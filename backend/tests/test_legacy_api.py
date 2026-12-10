"""Совместимость маршрутов Increment 03: /api/health, /api/analyze, /api/execute."""


def test_legacy_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["status"] == "ok"


def test_legacy_analyze(client):
    r = client.post("/api/analyze", json={"code": "def f(x):\n    return x + 1\n"})
    assert r.status_code == 200
    body = r.json()
    assert body["ok"] is True
    assert any(s["name"] == "f" for s in body["symbols"])


def test_legacy_analyze_syntax_error(client):
    r = client.post("/api/analyze", json={"code": "def ("})
    assert r.status_code == 200 and r.json()["ok"] is False


def test_legacy_execute(client):
    r = client.post("/api/execute", json={"code": "def f(n):\n    return 1 if n < 2 else n * f(n - 1)\nprint(f(10))\n"})
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["stdout"].strip() == "3628800"
    assert body["events"]
