"""SEC-02: SSRF через DNS rebinding (TOCTOU между проверкой netpolicy и соединением).

До исправления адрес проверялся ``netpolicy.check_url`` (своё DNS-разрешение), а httpx затем заново
разрешал имя при соединении. Сервер злоумышленника с TTL 0 отвечает на первый запрос публичным
адресом, на второй — 169.254.169.254 или внутренним адресом облака; узел API Request возвращает тело
ответа пользователю. Теперь соединение идёт на тот IP, который прошёл проверку (``Pinned*Transport``).

Тест использует собственный HTTP-сервер на 127.0.0.1:8881 и вымышленное имя ``rebind.test``, которого
нет в системном DNS: соединиться с ним можно, только если транспорт использует проверенный IP.
"""

from __future__ import annotations

import asyncio
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest

PORT = 8881


class _Handler(BaseHTTPRequestHandler):
    seen_hosts: list[str] = []

    def do_GET(self) -> None:  # noqa: N802
        _Handler.seen_hosts.append(self.headers.get("Host", ""))
        body = b'{"ok": true}'
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a: object) -> None:
        pass


@pytest.fixture
def server(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    for var in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"):
        monkeypatch.delenv(var, raising=False)
    _Handler.seen_hosts = []
    srv = ThreadingHTTPServer(("127.0.0.1", PORT), _Handler)
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield
    srv.shutdown()
    srv.server_close()


@pytest.fixture
def resolver() -> Iterator[list[list[str]]]:
    """Подменённый DNS: каждый вызов отдаёт следующий ответ из списка (имитация rebinding)."""
    from blockcode.ai import netpolicy

    answers: list[list[str]] = []
    calls: list[str] = []

    async def fake(host: str) -> list[str]:
        calls.append(host)
        return answers.pop(0) if len(answers) > 1 else answers[0]

    netpolicy.set_resolver_override(fake)
    yield answers
    netpolicy.set_resolver_override(None)


def test_async_transport_connects_to_checked_ip(server: None, resolver: list[list[str]]) -> None:
    from blockcode.ai import netpolicy

    resolver.append(["127.0.0.1"])

    async def go() -> httpx.Response:
        async with httpx.AsyncClient(transport=netpolicy.PinnedAsyncTransport("local")) as c:
            return await c.get(f"http://rebind.test:{PORT}/models")

    r = asyncio.run(go())
    assert r.status_code == 200
    assert _Handler.seen_hosts == [f"rebind.test:{PORT}"]  # Host исходного имени сохранён


def test_async_transport_blocks_metadata_even_without_precheck(resolver: list[list[str]]) -> None:
    from blockcode.ai import netpolicy

    resolver.append(["169.254.169.254"])

    async def go() -> None:
        async with httpx.AsyncClient(transport=netpolicy.PinnedAsyncTransport("external")) as c:
            await c.get("http://rebind.test/latest/meta-data/")

    with pytest.raises(netpolicy.NetPolicyError):
        asyncio.run(go())


def test_rebinding_between_check_and_connect_is_ineffective(server: None, resolver: list[list[str]]) -> None:
    """Первое разрешение — разрешённый адрес, второе — «внутренний». Транспорт разрешает имя один раз
    и соединяется с проверенным адресом; второе разрешение не используется."""
    from blockcode.ai import netpolicy

    resolver.extend([["127.0.0.1"], ["10.0.0.5"]])

    def go() -> httpx.Response:
        with httpx.Client(transport=netpolicy.PinnedTransport("local")) as c:
            return c.get(f"http://rebind.test:{PORT}/x")

    r = go()
    assert r.status_code == 200 and r.json() == {"ok": True}
    assert resolver == [["10.0.0.5"]]  # ровно одно разрешение имени на запрос


def test_adapters_use_pinned_transport_by_default() -> None:
    from blockcode.ai import netpolicy
    from blockcode.ai.providers import base

    base.set_transport_override(None)
    a = base.OpenAICompatibleAdapter(base_url="https://api.example.com/v1", api_key=None, kind="external")
    client = a._client()
    assert isinstance(client._transport, netpolicy.PinnedAsyncTransport)


def test_api_request_node_uses_pinned_transport() -> None:
    from blockcode.ai import netpolicy
    from blockcode.workflows import engine

    assert engine._http_transport is None
    assert isinstance(engine._default_http_transport("external"), netpolicy.PinnedTransport)


@pytest.mark.parametrize("addr", ["64:ff9b::a9fe:a9fe", "2002:a9fe:a9fe::1", "::a9fe:a9fe", "::ffff:169.254.169.254",
                                  "::127.0.0.1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "100.100.100.200",
                                  "fd00:ec2::254", "10.0.0.1", "127.0.0.1", "::1"])
def test_cloud_blocks_server_networks_and_ipv6_translations(cloud_settings: object, addr: str) -> None:
    import ipaddress

    from blockcode.ai import netpolicy

    with pytest.raises(netpolicy.NetPolicyError):
        netpolicy.check_ip(ipaddress.ip_address(addr), "external")


@pytest.mark.parametrize("url", ["http://2130706433/", "http://0x7f000001/", "http://0177.0.0.1/",
                                 "http://127.1/", "http://[::ffff:7f00:1]/", "http://169.254.169.254/"])
def test_cloud_blocks_numeric_ip_spellings(cloud_settings: object, url: str) -> None:
    """Десятичные, шестнадцатеричные, восьмеричные и сокращённые записи IP проверяются после
    разрешения (getaddrinfo приводит их к обычному адресу)."""
    from blockcode.ai import netpolicy

    with pytest.raises(netpolicy.NetPolicyError):
        asyncio.run(netpolicy.check_url(url, "external"))
