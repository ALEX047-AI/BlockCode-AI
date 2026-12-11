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

Ограничение: между проверкой DNS и соединением возможна подмена записи (DNS rebinding);
это смягчается тем, что redirect запрещены, а запросы идут только на фиксированные пути.
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from urllib.parse import urlsplit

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
    return check


def build_url(base_url: str, path: str) -> str:
    """Склеивает base_url и фиксированный путь провайдера. ``path`` — константа адаптера."""
    if not path.startswith("/") or ".." in path or "?" in path or "#" in path:
        raise NetPolicyError("Недопустимый путь запроса")
    return normalize_base_url(base_url) + path
