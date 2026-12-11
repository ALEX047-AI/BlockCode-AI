"""Сетевая политика AI Gateway (защита от SSRF).

Правила (CONTRACT.md §4):
* только схемы http/https, без логина/пароля в URL, без query и fragment в base_url;
* имя хоста разрешается через DNS, проверяется каждый полученный IP;
* loopback — только для подключения типа ``local`` и при ``settings.allow_loopback_ai``;
* частные сети (RFC 1918, ULA, CGNAT) — только при ``settings.allow_private_ai``;
* в облачном режиме (``BLOCKCODE_MODE=cloud``) loopback и частные сети запрещены всегда:
  это сеть облачного сервера, а не компьютер пользователя (флаги ALLOW_* игнорируются);
* link-local и адреса метаданных облаков (169.254.0.0/16, fe80::/10, fd00:ec2::254),
  0.0.0.0/::, multicast и зарезервированные адреса — запрещены всегда;
* перенаправления не выполняются (``follow_redirects=False`` в адаптерах);
* gateway обращается только к фиксированным путям провайдера (``build_url``), поэтому
  не может использоваться как общий прокси.

DNS rebinding (SECURITY_REPORT SEC-02): транспорты :class:`PinnedAsyncTransport` (AI Gateway) и
:class:`PinnedTransport` (узел API Request) разрешают имя один раз, проверяют адреса и соединяются
именно с проверенным IP (заголовок ``Host`` и SNI/проверка сертификата — по исходному имени).
Если для адреса задан исходящий прокси окружения (``HTTPS_PROXY`` и т. п.), соединение идёт через
прокси: имя разрешает прокси, поэтому защиту от rebinding в такой конфигурации обеспечивает он.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
import urllib.request
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlsplit

import httpx

from ..config import get_settings
from .models import is_loopback_host as is_loopback_host

IPAddress = ipaddress.IPv4Address | ipaddress.IPv6Address
Resolver = Callable[[str], Awaitable[list[str]]]

_ALWAYS_BLOCKED = [ipaddress.ip_network(n) for n in (
    "169.254.0.0/16", "fe80::/10", "fd00:ec2::254/128", "0.0.0.0/8", "::/128",
    "224.0.0.0/4", "ff00::/8", "240.0.0.0/4", "255.255.255.255/32",
)]
_PRIVATE = [ipaddress.ip_network(n) for n in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "fc00::/7",
)]

_resolver_override: Resolver | None = None


class NetPolicyError(Exception):
    """Адрес запрещён сетевой политикой. Сообщение безопасно для показа пользователю."""


@dataclass
class UrlCheck:
    url: str
    host: str
    scheme: str
    warnings: list[str] = field(default_factory=list)
    # Проверенный адрес для соединения (IP-литерал или первый адрес из DNS); пусто — не разрешался
    address: str = ""


def set_resolver_override(resolver: Resolver | None) -> None:
    """Подмена DNS-резолвера (только для тестов)."""
    global _resolver_override
    _resolver_override = resolver


async def _resolve(host: str) -> list[str]:
    if _resolver_override is not None:
        return await _resolver_override(host)
    loop = asyncio.get_running_loop()
    infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    return sorted({str(info[4][0]) for info in infos})


def normalize_base_url(url: str) -> str:
    return url.strip().rstrip("/")


def check_url_syntax(url: str, kind: str) -> UrlCheck:
    """Статическая проверка адреса (без DNS): схема, хост, IP-литералы."""
    url = normalize_base_url(url)
    try:
        parts = urlsplit(url)
        port = parts.port  # ValueError при неверном порте
    except ValueError as exc:
        raise NetPolicyError("Некорректный адрес сервера") from exc
    if parts.scheme not in ("http", "https"):
        raise NetPolicyError("Разрешены только адреса http:// и https://")
    if parts.username or parts.password:
        raise NetPolicyError("Логин и пароль в адресе запрещены — используйте поле ключа")
    if parts.query or parts.fragment:
        raise NetPolicyError("Адрес сервера не должен содержать параметры запроса или фрагмент")
    host = (parts.hostname or "").lower()
    if not host:
        raise NetPolicyError("В адресе не указан хост")
    if port == 0:
        raise NetPolicyError("Некорректный порт")
    check = UrlCheck(url=url, host=host, scheme=parts.scheme)
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None:
        check_ip(ip, kind)
    elif is_loopback_host(host):
        _check_loopback(kind)
    if parts.scheme == "http" and kind == "custom_server":
        check.warnings.append("Соединение без TLS (http://): данные и ключ передаются в открытом виде")
    if parts.scheme == "http" and kind == "external":
        check.warnings.append("Внешний провайдер по http:// без TLS — проверьте адрес")
    return check


def _check_loopback(kind: str) -> None:
    if get_settings().is_cloud:
        # В облаке «localhost» — это сам сервер BlockCode, а не компьютер пользователя (SSRF во внутренние
        # службы). Локальный сервер пользователя облачный backend достичь не может.
        raise NetPolicyError("В облачном режиме адреса loopback запрещены: это сервер BlockCode, "
                             "а не ваш компьютер. Используйте внешний адрес провайдера")
    if kind != "local":
        raise NetPolicyError("Адреса loopback разрешены только для локального подключения")
    if not get_settings().allow_loopback_ai:
        raise NetPolicyError("Подключения к loopback отключены (BLOCKCODE_ALLOW_LOOPBACK_AI=0)")


def check_ip(ip: IPAddress, kind: str) -> None:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped
    for net in _ALWAYS_BLOCKED:
        if ip.version == net.version and ip in net:
            raise NetPolicyError("Адрес запрещён: link-local, метаданные облака или зарезервированная сеть")
    if ip.is_loopback:
        _check_loopback(kind)
        return
    for net in _PRIVATE:
        if ip.version == net.version and ip in net:
            if get_settings().is_cloud:
                raise NetPolicyError("В облачном режиме адреса частных сетей запрещены (сеть сервера BlockCode)")
            if not get_settings().allow_private_ai:
                raise NetPolicyError("Адреса частных сетей запрещены (включите BLOCKCODE_ALLOW_PRIVATE_AI=1)")
            return
    if ip.is_private or ip.is_reserved or ip.is_unspecified:
        if not get_settings().allow_private_ai:
            raise NetPolicyError("Адрес из служебной или частной сети запрещён")


async def check_url(url: str, kind: str) -> UrlCheck:
    """Полная проверка перед запросом: синтаксис + разрешение DNS + проверка каждого IP."""
    check = check_url_syntax(url, kind)
    try:
        ipaddress.ip_address(check.host)
        check.address = check.host
        return check  # IP-литерал уже проверен
    except ValueError:
        pass
    try:
        addresses = await _resolve(check.host)
    except (OSError, UnicodeError) as exc:
        raise NetPolicyError(f"Не удалось разрешить имя хоста {check.host}") from exc
    if not addresses:
        raise NetPolicyError(f"Не удалось разрешить имя хоста {check.host}")
    for addr in addresses:
        check_ip(ipaddress.ip_address(addr.split("%", 1)[0]), kind)
    check.address = addresses[0].split("%", 1)[0]
    return check


def build_url(base_url: str, path: str) -> str:
    """Склеивает base_url и фиксированный путь провайдера. ``path`` — константа адаптера."""
    if not path.startswith("/") or ".." in path or "?" in path or "#" in path:
        raise NetPolicyError("Недопустимый путь запроса")
    return normalize_base_url(base_url) + path


# ---------------------------------------------------------------------------- транспорты с привязкой IP

def _origin_of(url: httpx.URL) -> str:
    """``scheme://host[:port]`` запроса (без пути и параметров) — для проверки политикой."""
    return normalize_base_url(str(url.copy_with(raw_path=b"/", fragment=None)))


def _env_proxy(url: httpx.URL) -> str | None:
    """Исходящий прокси окружения для адреса (как у httpx с trust_env) или None."""
    proxies = urllib.request.getproxies()
    proxy = proxies.get(url.scheme) or proxies.get("all")
    if not proxy or urllib.request.proxy_bypass(url.host):
        return None
    return proxy


def _pin(request: httpx.Request, check: UrlCheck) -> None:
    host = request.url.host
    if not check.address or check.address == host:
        return
    # Host уже выставлен httpx по исходному имени; SNI и проверка сертификата — тоже по нему.
    request.url = request.url.copy_with(host=check.address)
    request.extensions = {**request.extensions, "sni_hostname": host}


class PinnedAsyncTransport(httpx.AsyncBaseTransport):
    """Async-транспорт: проверка netpolicy и соединение с проверенным IP в одном шаге (SEC-02)."""

    def __init__(self, kind: str, **transport_kwargs: Any) -> None:
        self._kind = kind
        self._kwargs = transport_kwargs
        self._direct = httpx.AsyncHTTPTransport(**transport_kwargs)
        self._proxied: dict[str, httpx.AsyncHTTPTransport] = {}

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        check = await check_url(_origin_of(request.url), self._kind)
        proxy = _env_proxy(request.url)
        if proxy:
            inner = self._proxied.get(proxy)
            if inner is None:
                inner = self._proxied[proxy] = httpx.AsyncHTTPTransport(proxy=proxy, **self._kwargs)
            return await inner.handle_async_request(request)
        _pin(request, check)
        return await self._direct.handle_async_request(request)

    async def aclose(self) -> None:
        await self._direct.aclose()
        for t in self._proxied.values():
            await t.aclose()


def _check_sync(url: str, kind: str) -> UrlCheck:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return asyncio.run(check_url(url, kind))
    box: dict[str, Any] = {}

    def target() -> None:
        try:
            box["v"] = asyncio.run(check_url(url, kind))
        except BaseException as exc:  # noqa: BLE001 — передаётся вызывающему
            box["e"] = exc

    import threading

    t = threading.Thread(target=target)
    t.start()
    t.join()
    if "e" in box:
        raise box["e"]
    result: UrlCheck = box["v"]
    return result


class PinnedTransport(httpx.BaseTransport):
    """Синхронный вариант :class:`PinnedAsyncTransport` (узел API Request Agent Studio)."""

    def __init__(self, kind: str, **transport_kwargs: Any) -> None:
        self._kind = kind
        self._kwargs = transport_kwargs
        self._direct = httpx.HTTPTransport(**transport_kwargs)
        self._proxied: dict[str, httpx.HTTPTransport] = {}

    def handle_request(self, request: httpx.Request) -> httpx.Response:
        check = _check_sync(_origin_of(request.url), self._kind)
        proxy = _env_proxy(request.url)
        if proxy:
            inner = self._proxied.get(proxy)
            if inner is None:
                inner = self._proxied[proxy] = httpx.HTTPTransport(proxy=proxy, **self._kwargs)
            return inner.handle_request(request)
        _pin(request, check)
        return self._direct.handle_request(request)

    def close(self) -> None:
        self._direct.close()
        for t in self._proxied.values():
            t.close()
