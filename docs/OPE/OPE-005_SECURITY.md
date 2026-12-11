# OPE-005 — Security Reviewer (волна 2): краткий отчёт

Ветка `ope005/security`, 2026-12-11, база `8ae68a2`. Внутренняя проверка, не внешний аудит.
Полный отчёт: [docs/SECURITY/SECURITY_REPORT.md](../SECURITY/SECURITY_REPORT.md).

**Блокирующих уязвимостей для публичного CLOUD-режима: 0** (после исправлений ветки и при выполнении
требований развёртывания `SECURITY.md`). Главный принятый риск — нет изоляции исполнения уровня контейнера (SEC-11).

## Сделано

| ID | Серьёзность | Статус | Суть |
|---|---|---|---|
| SEC-01 | medium | fixed | атомарный лимит попыток входа/регистрации/сброса (TOCTOU) |
| SEC-02 | high (cloud) | fixed | соединение AI Gateway и API Request только с проверенным IP (DNS rebinding) |
| SEC-03 | medium | fixed | заголовки безопасности для API, SPA и отказов Guard |
| SEC-04 | low | fixed | лимит проверок текущего пароля (смена пароля, удаление аккаунта) |
| SEC-05 | low | fixed | запрос сброса не раскрывает существование аккаунта (фоновая отправка) |
| SEC-06 | medium (cloud) | fixed | квоты запусков для кода из Agent Studio |
| SEC-07 | low | fixed | занятый `request_id` AI-запроса → 409 |
| SEC-08 | low/medium | mitigated | D-O5: внешний ключ секретов (`BLOCKCODE_SECRETS_KEY_FILE`/`…_KEY`), миграция |
| SEC-10 | low | fixed | открытое перенаправление `?next=` через управляющие символы |
| SEC-09, 11–17 | info…medium | проверено / accepted | см. полный отчёт §3–§4 |

Файлы: `backend/blockcode/api/security_headers.py` (новый), `api/app.py`, `api/routes_ai.py`,
`accounts/service.py`, `accounts/store.py`, `ai/netpolicy.py`, `ai/providers/base.py`, `ai/gateway.py`,
`ai/secrets.py`, `workflows/engine.py`, `workflows/tools.py`, `frontend/src/account/auth.ts`;
тесты `backend/tests/security/` (7 файлов), `frontend/src/account/safeNext.security.test.ts`;
документы `docs/API/CONTRACT.md` (429/409 для auth и chat), `SECURITY.md`, `.env.example`, этот отчёт.

## Проверки (Linux, Python 3.13, 2026-12-11)

| Команда | Результат |
|---|---|
| `.venv/bin/python -m ruff check backend` | All checks passed |
| `mypy blockcode` / `--platform win32` | Success: no issues found in 81 source files (оба) |
| `pytest -p no:cacheprovider -o addopts= -q` | **1006 passed, 3 skipped** (из них `tests/security/` — 41) |
| `npx tsc -b` | без ошибок |
| `npx vitest run` | 41 файл, 499 тестов passed |
| `npm run lint` | 0 errors, 6 warnings (прежние `react-hooks/exhaustive-deps`) |
| `npm run check:tokens` | ок (302 файла) |

Наблюдение: в одном полном прогоне `test_agent_studio_matrix.py::test_cancel_and_history` упал один раз
(тайминг под нагрузкой), в 4 отдельных прогонах и в повторном полном прогоне — проходит.
Не запускались: e2e, `vite build` (frontend изменён только в `auth.ts`).

## Не проверено
Реальное развёртывание за HTTPS-прокси, Windows, живые AI-провайдеры и SMTP, исходящий прокси окружения
(SEC-02, остаток), `pip-audit`/`npm audit` в этой ветке.

## Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| RQ-SEC-01 | Лимит попыток аутентификации атомарен | VERIFIED | `tests/security/test_sec_auth.py` |
| RQ-SEC-02 | Исходящие запросы AI/API Request соединяются только с проверенным IP | VERIFIED (без исходящего прокси) | `tests/security/test_sec_ssrf.py` |
| RQ-SEC-03 | Заголовки безопасности HTTP | VERIFIED | `tests/security/test_sec_headers.py` |
| RQ-SEC-04 | Квоты запусков облака для workflow | VERIFIED | `tests/security/test_sec_quotas.py` |
| RQ-SEC-05 | Ключ секретов AI вне каталога данных с миграцией | VERIFIED | `tests/security/test_sec_secrets_key.py` |
| RQ-SEC-06 | Все маршруты облака: сессия, CSRF, Origin | VERIFIED | `tests/security/test_sec_cloud_routes.py` |
| RQ-SEC-07 | Изоляция исполнения уровня контейнера в облаке | NOT_IMPLEMENTED (accepted, SEC-11) | SECURITY_REPORT §3 |

## Возможные конфликты при слиянии
`api/app.py` (подключение middleware), `accounts/service.py`, `ai/netpolicy.py`, `ai/providers/base.py`,
`workflows/engine.py`, `docs/API/CONTRACT.md`, `SECURITY.md`, `.env.example`.
