# Аудит зависимостей BlockCode AI

Дата проверки: 2026-12-11 (OPE-005, ветка `ope005/quality`). Проверка повторяется в CI, задание
«Аудит зависимостей» (`.github/workflows/ci.yml`).

## 1. Как проверяется

| Область | Команда | Порог в CI |
|---|---|---|
| frontend, production-зависимости | `cd frontend && npm audit --omit=dev --audit-level=high` | блокирует при high и critical |
| frontend, все зависимости | `cd frontend && npm audit` | отчёт (не блокирует) |
| набор ESLint (`frontend/tools/lint`) | `cd frontend/tools/lint && npm audit` | вручную, только инструменты разработки |
| backend, runtime | `pip-audit -r backend/requirements.lock` (pip-audit 2.10.1) | блокирует при любой известной уязвимости |
| backend, инструменты разработки | `pip-audit -r backend/requirements-dev.lock` | вручную |
| сборка desktop | `pip-audit -r <(echo pyinstaller==6.22.3)` | вручную |

`pip-audit -r` сам разрешает транзитивные зависимости lock-файла в изолированном окружении, поэтому
транзитивные пакеты проверяются тоже. База — PyPI Advisory Database / OSV; для npm — GitHub Advisory Database.

## 2. Результат на 2026-12-11

| Проверка | До | После |
|---|---|---|
| `npm audit` (frontend, все) | 4 (2 moderate, 2 high) | 0 |
| `npm audit --omit=dev` (frontend) | 4 | 0 |
| `npm audit` (frontend/tools/lint) | — (набора не было) | 0 |
| `pip-audit -r backend/requirements.lock` | 0 | 0 |
| `pip-audit -r backend/requirements-dev.lock` | 0 | 0 |
| `pip-audit` по установленному `.venv` (включая pip) | 0 | 0 |
| `pip-audit` pyinstaller 6.22.3 | 0 | 0 |

### Устранённые уязвимости

npm считал 4 уязвимых пакета: dompurify (high), monaco-editor (moderate, через dompurify), react-router (high),
react-router-dom (moderate, через react-router). Уровни отдельных бюллетеней — по `npm audit --json` на базовой точке `446c049`.

| Идентификатор | Зависимость | Уровень | Применимость к BlockCode AI | Исправление |
|---|---|---|---|---|
| GHSA-qm7q-q8h9-jg8q | dompurify ≤ 3.4.18 (через monaco-editor 0.58.0) | moderate | Monaco использует DOMPurify для markdown в подсказках; режим `SAFE_FOR_TEMPLATES`, которого касается обход, BlockCode не включает. Эксплуатируемость низкая, но пакет входит в сборку | `overrides`: `monaco-editor > dompurify ^3.5.1` (установлено 3.5.1). monaco-editor 0.58.0 — последняя версия, обновления с исправленной зависимостью нет; откат на 0.53 (`npm audit fix --force`) отвергнут |
| GHSA-hrxw-jjj6-2g2j | dompurify ≤ 3.4.18 | high | то же | то же |
| GHSA-wrjc-x8rr-h8h6 | react-router 6.0.0–7.18.2 (через react-router-dom 6.30.6) | moderate | открытое перенаправление через `\` в `<Link>`/`useNavigate`; в IDE пути строятся из идентификаторов проектов и студий, внешних адресов в навигации нет | react-router-dom 7.18.7 (react-router 7.18.7) |
| GHSA-337j-9hxr-rhxg | react-router | moderate | касается SSR-гидратации; IDE — SPA без SSR, не применимо | то же |
| GHSA-7m2v-44vx-v55w | react-router | moderate | касается `redirect()` в загрузчиках данных; в IDE загрузчики не используются | то же |
| GHSA-x8j4-g9rr-8j87 | react-router | high | ReDoS в `matchPath`/`matchRoutes` на длинных путях; путь задаёт сам пользователь в своём браузере | то же |

Переход react-router 6 → 7: флаги `future.v7_*` удалены из `App.tsx` и тестов — в v7 это поведение по
умолчанию, поведение маршрутов не меняется. Регрессия: tsc, vitest, ESLint, vite build, все e2e на
production-сборке (см. [OPE-005_QUALITY.md](../OPE/OPE-005_QUALITY.md)).

## 3. Оставшиеся уязвимости

Нет известных уязвимостей в зависимостях npm и PyPI на дату проверки.

| Идентификатор | Зависимость | Уровень | Применимость | Эксплуатируемость | Доступное исправление | Решение |
|---|---|---|---|---|---|---|
| — | — | — | — | — | — | — |

## 4. Что не проверялось

- Пакеты ОС в базовых образах Docker (`node:22-bookworm-slim`, `python:3.12-slim`): сканер образов
  (trivy/grype) не запускался, Docker daemon в среде разработки недоступен. Образы закреплены по дайджесту
  в `Dockerfile`; обновлять дайджест при выходе исправлений.
- CPython, встраиваемый PyInstaller в desktop-сборку, берётся из `actions/setup-python` (3.12, последний
  выпуск на момент сборки) и отдельно не проверяется.
- Действия GitHub закреплены по SHA (`ci.yml`); их уязвимости отслеживаются вручную при обновлении.
