# API BlockCode AI 2.0 — обзор

Подробный контракт (поля, коды ошибок, инварианты) — [CONTRACT.md](CONTRACT.md). Этот документ — карта API
и способы получить актуальную спецификацию OpenAPI.

## 1. Получение OpenAPI

Backend построен на FastAPI, спецификация генерируется из кода:

| Адрес | Что |
|---|---|
| `http://127.0.0.1:8765/docs` | Swagger UI |
| `http://127.0.0.1:8765/redoc` | ReDoc |
| `http://127.0.0.1:8765/openapi.json` | OpenAPI JSON |

Без запуска сервера:

```bash
cd backend && ../.venv/bin/python -c "import json; from blockcode.api.app import create_app; \
print(json.dumps(create_app().openapi(), ensure_ascii=False, indent=1))" > openapi.json
```

На 2026-12-10 спецификация содержит **106 операций**: 102 в `/api/v2` и 4 совместимых
(`GET /api/health`, `GET /api/v2/health`, `POST /api/analyze`, `POST /api/execute` — последние два
сохранены из версии 1.x, ADR-009).

## 2. Общие правила

- Базовый префикс — `/api/v2`. JSON в snake_case (ADR-007).
- Ошибка: HTTP-код и тело `{"error": {"code": "...", "message": "...", "details": ..., "request_id": "..."}}`.
  Частые коды: 404 `project_not_found` и аналогичные, 409 `version_conflict` / `revision_conflict` / `workspace_conflict`,
  413 `limit_exceeded` (тело больше 8 МБ, импорт — 50 МБ), 422 `invalid_path` и ошибки валидации,
  403 `forbidden_host` / `forbidden_origin`.
- **Host.** Допустимы только имена из `BLOCKCODE_ALLOWED_HOSTS` (по умолчанию `127.0.0.1`, `localhost`, `::1`).
- **Origin (ADR-015).** Изменяющие запросы (POST, PUT, PATCH, DELETE) с заголовком `Origin` принимаются, только
  если это тот же хост, что в `Host`, адрес из `BLOCKCODE_CORS_ORIGINS` или локальный адрес из
  `BLOCKCODE_ALLOWED_HOSTS` на любом порту. `Origin: null` отклоняется; запросы без `Origin` (CLI, тесты)
  пропускаются.
- Аутентификации нет: сервер рассчитан на локальную работу одного пользователя на `127.0.0.1`.
- Потоковые ответы — Server-Sent Events на POST: `/projects/{pid}/runs/stream`, `/projects/{pid}/ai/chat`.
  Клиент — `frontend/src/api/sse.ts`.
- Оптимистическая блокировка: `base_version` (файл), `base_revision` (проект), `base_versions` (changeset),
  `workspace_version` (блоки).

## 3. Группы операций

| Тег | Операций | Основные маршруты |
|---|---|---|
| Health | 2 | `GET /api/health`, `GET /api/v2/health` |
| Projects | 28 | `/templates`, `/projects` (CRUD, import, duplicate, open, export, integrity, revisions, restore), `/files` (content, rename, history), `/blocks`, `/changesets` (apply, reject, revert) |
| Analysis | 7 | `POST /analyze` (stateless), `POST /projects/{pid}/analyze`, `/graph`, `/graph/outline`, `/graph/edges/{id}/review`, `/graph/export`, совместимый `POST /api/analyze` |
| Execution | 8 | `POST /execute` (stateless), `/projects/{pid}/runs` (recorded), `/runs/stream` (SSE, live), `/runs/{id}/cancel`, `/runs/{id}/export`, совместимый `POST /api/execute` |
| AI | 25 | `/ai/providers`, `/ai/status`, `/ai/enable`, `/ai/disable`, `/ai/profiles` (CRUD, key, models, test, activate, duplicate, export), `/ai/assignments`, `/ai/logs`, `/ai/estimate`, `/projects/{pid}/ai-policy`, `/ai/context-preview`, `/ai/chat` (SSE), `/ai/requests/{id}/cancel` |
| Workflows | 16 | `/workflows/node-types`, `/workflows/validate`, `/projects/{pid}/workflows` (CRUD, demos, import, export, validate, runs), `/workflow-runs/{rid}` (approve, cancel) |
| App Builder | 10 | `/projects/{pid}/app` (get, put, demo, validate, generate, openapi, preview, export/check, export, write) |
| Settings | 3 | `GET/PUT /settings`, `GET /inbox` |
| Blocks | 7 | `/blocks/from-python`, `/blocks/to-python`, `/blocks/supported`, `/blocks/vocabulary`, `/projects/{pid}/blocks/check`, `/blocks/import`, `/blocks/history` |

## 4. Примеры

```bash
B=http://127.0.0.1:8765/api/v2

curl -s $B/health
curl -s $B/templates
# Создать проект из шаблона
curl -s -X POST $B/projects -H 'Content-Type: application/json' \
  -d '{"name": "Демо", "template_id": "python_calculator"}'
# Stateless-исполнение
curl -s -X POST $B/execute -H 'Content-Type: application/json' \
  -d '{"files": {"main.py": "print(6*7)"}, "entry": "main.py"}'
# Python → блоки
curl -s -X POST $B/blocks/from-python -H 'Content-Type: application/json' -d '{"code": "x = 1\nprint(x)"}'
```

Точные схемы запросов — в `/docs` работающего сервера. При расхождении примеров и OpenAPI верен OpenAPI.

## 5. Изменение API

Порядок: `CONTRACT.md` → маршрут и модель backend → тест `tests/test_*_api.py` → `frontend/src/api/types.ts`
и клиент. Совместимые маршруты `/api/health`, `/api/analyze`, `/api/execute` менять нельзя.
