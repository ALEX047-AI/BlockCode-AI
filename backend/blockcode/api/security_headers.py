"""Заголовки безопасности HTTP-ответов backend (OPE-005, SECURITY_REPORT SEC-03).

Внешний ASGI-слой: заголовки получают все ответы, включая отказы Guard/AuthMiddleware и статику.

* все ответы: ``X-Content-Type-Options: nosniff``, ``X-Frame-Options: DENY``,
  ``Referrer-Policy: same-origin`` (адрес ``/reset?token=…`` не уходит на чужие сайты),
  ``Cross-Origin-Opener-Policy: same-origin``; по https — ``Strict-Transport-Security``;
* ``/api/*``: ``Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`` (JSON и SSE не
  исполняются как документ) и ``Cache-Control: no-store``, если маршрут не задал свой;
* прочее (SPA, сайт): CSP без ограничения скриптов — ``object-src 'none'; base-uri 'self';
  form-action 'self'; frame-ancestors 'none'``. Ограничить ``script-src`` нельзя без отдельного
  источника для preview App Builder: документ ``iframe srcdoc`` наследует CSP родителя, а preview
  исполняет встроенные скрипты (решение — в SECURITY_REPORT, «Идеи для 2.1»).

Маршрут может задать свои значения: существующие заголовки не перезаписываются.
"""

from __future__ import annotations

from typing import Any

API_CSP = b"default-src 'none'; frame-ancestors 'none'"
PAGE_CSP = b"object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
HSTS = b"max-age=31536000"

_COMMON: tuple[tuple[bytes, bytes], ...] = (
    (b"x-content-type-options", b"nosniff"),
    (b"x-frame-options", b"DENY"),
    (b"referrer-policy", b"same-origin"),
    (b"cross-origin-opener-policy", b"same-origin"),
)


def _is_api(path: str) -> bool:
    return path == "/api" or path.startswith("/api/")


class SecurityHeadersMiddleware:
    def __init__(self, app: Any) -> None:
        self.app = app

    async def __call__(self, scope: Any, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        api = _is_api(scope.get("path", ""))
        https = scope.get("scheme") == "https"

        async def send_with_headers(message: Any) -> None:
            if message.get("type") == "http.response.start":
                headers = list(message.get("headers", []))
                present = {k.lower() for k, _ in headers}
                extra = list(_COMMON)
                extra.append((b"content-security-policy", API_CSP if api else PAGE_CSP))
                if api:
                    extra.append((b"cache-control", b"no-store"))
                if https:
                    extra.append((b"strict-transport-security", HSTS))
                headers.extend((k, v) for k, v in extra if k not in present)
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)
