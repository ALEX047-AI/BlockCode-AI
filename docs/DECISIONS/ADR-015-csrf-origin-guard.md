# ADR-015. Защита от CSRF проверкой Origin

- **Статус:** Принято (QA, дефект D-2)
- **Дата:** 2026-12-10

## Контекст

CORS запрещает чужой странице читать ответы, но браузер отправляет «простые» запросы (form, multipart,
text/plain, POST без тела) без предварительного запроса. Чужой сайт мог импортировать проект, применить
changeset или включить AI на локальном backend пользователя (QA, D-2). Аутентификации и cookie нет, так что
токены CSRF привязать не к чему.

## Решение

`GuardMiddleware` (`api/app.py`) отклоняет POST/PUT/PATCH/DELETE с заголовком `Origin` не из списка: тот же хост,
что в `Host`; `BLOCKCODE_CORS_ORIGINS`; локальные адреса из `BLOCKCODE_ALLOWED_HOSTS` на любом порту (dev-сервер
Vite). Ответ — 403 `forbidden_origin`. `Origin: null` (sandbox-iframe, file://) отклоняется. Запросы без Origin
(CLI, тесты, настольный лаунчер) пропускаются. Тот же слой проверяет `Host` (DNS rebinding → 403
`forbidden_host`) и лимиты размера тела, в том числе chunked.

## Альтернативы

- CSRF-токены: нет сессии, к которой их привязать.
- Требовать `Content-Type: application/json` для всех изменяющих запросов: ломает multipart-импорт, POST без тела остаются уязвимыми.

## Последствия

- `backend/tests/test_security_guard.py` (+8 тестов); проверено, что dev-прокси Vite не ломается (`ai.mjs` через Vite: 12/12).
- Preview App Builder (sandbox без same-origin) не может вызывать API IDE — так и задумано.
