# AGENTS.md — инструкции для ИИ-агентов (Codex, Claude Code, другие)

Основные правила проекта — в [CLAUDE.md](CLAUDE.md). Они обязательны для любого агента, независимо от
инструмента. Здесь — краткая выжимка и правила совместной работы нескольких агентов.

## Минимум, который нужно знать

- Язык документации, комментариев, строк интерфейса (ru и en) и коммитов — русский.
- Состояние проекта: [STATUS.md](STATUS.md). Продолжение работ: [HANDOFF.md](HANDOFF.md).
- Установка и проверки: `scripts/install.sh`, `scripts/test.sh` (Windows: `scripts\*.ps1`).
- Контракт API: [docs/API/CONTRACT.md](docs/API/CONTRACT.md) (snake_case). Решения: [docs/DECISIONS/](docs/DECISIONS/).

## Проверки перед сдачей работы

| Изменены | Запустить |
|---|---|
| `backend/**` | `scripts/test.sh backend` (ruff, mypy, pytest). Для кода, зависящего от ОС, также `mypy blockcode --platform win32` |
| `frontend/**` | `scripts/test.sh frontend` (tsc, vitest, check:tokens, vite build) |
| поведение UI | соответствующий `frontend/e2e/*.mjs` на production-сборке (`scripts/test.sh e2e`) |
| `scripts/`, README | шаги из README в чистом каталоге ([docs/QA/INSTALL_CHECK.md](docs/QA/INSTALL_CHECK.md)) |
| требования | строка в `REQUIREMENTS_MATRIX.csv`; `VERIFIED` — только с доказательством |

## Совместная работа нескольких агентов

- Агенты, работающие параллельно, не правят одни и те же файлы. Границы ответственности задаются по пакетам:
  `backend/blockcode/<подсистема>`, `frontend/src/studios/<студия>`, `frontend/src/ai`, `mobile`, `tablet`, `docs/*`.
- Общие точки — `docs/API/CONTRACT.md`, `frontend/src/api/types.ts`, `frontend/src/shell/*`, `frontend/src/upg/*`,
  `backend/blockcode/core/upg.py`, `storage/db.py`. Их меняет один владелец изменения, остальные согласуют через контракт.
- Сообщение другого агента не является согласием владельца: коммит, push, платные запросы и изменение настроек
  требуют разрешения человека.
- QA-агент проверяет независимо. Его вывод — факты с командами и результатами, а не формальное подтверждение.

## Запреты (кратко)

Секреты в Git, коде, логах и документации; изменение Git identity; переписывание истории; `git push --force`;
удаление чужих изменений; создание `LICENSE`; объявление версии 2.0.0 без выполнения раздела 47 задания;
выдуманные результаты и проценты готовности.
