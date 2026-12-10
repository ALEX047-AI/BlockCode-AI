# HANDOFF — BlockCode AI 2.0 (инженерная передача работ)

Документ для инженера или ИИ-агента, который продолжает проект. Текущее состояние — [STATUS.md](STATUS.md),
история этапов — [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md), правила работы — [CLAUDE.md](CLAUDE.md) и
[AGENTS.md](AGENTS.md).

## 1. Исходное положение

- Репозиторий `github.com/ALEX047-AI/blockcode-ai`, ветка `development/blockcode-2.0` (в `origin`), `main` = `a6f5c3a`.
- Версия `2.0.0-rc.1`. Этапы INIT…REL выполнены. CI зелёный на Linux и Windows, exe и установщик собираются в CI.
  Релизные архивы — вне Git (см. [docs/RELEASE/RELEASE_CHECK.md](docs/RELEASE/RELEASE_CHECK.md)).
- Владелец проекта — Александр Сухарев. Решения владельца имеют высший приоритет (раздел 6 задания). Пример —
  обязательная сборка exe (ADR-014).

## 2. Как развернуть рабочее окружение

```bash
git clone https://github.com/ALEX047-AI/blockcode-ai.git && cd blockcode-ai
git checkout development/blockcode-2.0
scripts/install.sh --prod          # .venv, lock-файлы, npm ci, frontend/dist
scripts/test.sh                    # ruff, mypy, pytest; tsc, vitest, токены, build (≈ 2 мин)
scripts/run.sh dev                 # http://127.0.0.1:5173/ (Vite) + backend :8765
scripts/run.sh prod                # http://127.0.0.1:8765/
```

E2E (Linux, нужен Chrome; путь задаётся `CHROME`, по умолчанию `/usr/bin/google-chrome`):

```bash
scripts/test.sh e2e                # 8 скриптов, каждый на своём чистом каталоге данных и тестовом AI-провайдере
# или один скрипт вручную:
BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/frontend/dist \
  .venv/bin/python -m uvicorn blockcode.api.app:app --port 8781 &
(cd frontend && BC_URL=http://127.0.0.1:8781 node e2e/full-scenario.mjs)
```

Исследование: `cd backend && ../.venv/bin/python -m research.run_all --skip-baseline` (≈ 4 мин),
см. [docs/RESEARCH/RESEARCH_REPORT.md](docs/RESEARCH/RESEARCH_REPORT.md) §7.

## 3. Открытые проблемы

Из [docs/QA/QA_REPORT.md](docs/QA/QA_REPORT.md) §6, обновлено на 2026-12-10:

| № | Серьёзность | Состояние | Описание |
|---|---|---|---|
| D-O1 | средняя | **закрыт** | BC-TC-067: README переписан, шаги проверены в чистом клоне ([docs/QA/INSTALL_CHECK.md](docs/QA/INSTALL_CHECK.md)) |
| D-O2 | высокая (релиз) | **закрыт** | CI на Windows исправлен (`7cd546a`, `dd291c6`): кодировки в тестах, `-X utf8` у эталонного CPython, права ключа только на POSIX, путь к `.exe`. Прогон `48607696693` — все задания зелёные |
| D-O3 | низкая | открыт | баннер «Backend недоступен» появляется только после серии повторов (до ~30 с) |
| D-O4 | низкая | открыт (не дефект кода) | русский текст в пользовательских данных шаблонов в en-интерфейсе |
| D-O5 | низкая | открыт | ключ Fernet лежит рядом с `ai_secrets.enc` (на POSIX оба 0600; на Windows защищены только ACL профиля пользователя) |
| D-O6 | инфо | документирован | `str.format`/`format()` недоступны в песочнице (EXECUTION_ENGINE.md) |
| D-O7 | инфо | открыт | BC-TC-030…033, 089, 090 проверены только на имитации HTTP; живые тесты (`BLOCKCODE_LIVE_TESTS=1`) не запускались |

Реестр технического долга (TD-1…TD-20) — в [docs/DEVELOPER_GUIDE/README.md](docs/DEVELOPER_GUIDE/README.md) §10.

## 4. Следующие шаги (по порядку)

1. **Windows вручную:** установить `BlockCode-AI-2.0.0-rc.1-windows-x64-setup.exe` (артефакт CI
   `blockcode-ai-windows` или `binaries/` в Release-архиве), запуск, `--self-test`, Live Execution
   (на Windows песочница без `rlimit`), `scripts/*.ps1`. Записать результат в `docs/QA/`.
2. **Живые AI-проверки** — только при наличии разрешённых ключей и согласия владельца на расходы:
   `BLOCKCODE_LIVE_TESTS=1 pytest tests/test_ai_live.py -m live` (только бесплатные списки моделей), затем
   ручная проверка чата через AICM. Ollama — на машине backend.
3. **Сравнение с артбордами** (RQ-042-03, RQ-047-04): скриншоты `visual-qa.mjs` против `docs/DESIGN/artboards/`.
4. **Сопровождение:** D-O3 (быстрее показывать «Backend недоступен»), D-O5 (ключ Fernet отдельно от секретов
   или через ОС-хранилище), RQ-022-02 (пауза Live Execution), RQ-033-03 (workflows и App Builder в
   `.bcproj.zip`), `npm audit` (RQ-035-06), CALLS recall (RQ-021-02).
5. Повторить RCM ([REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv)) и решить вопрос о версии 2.0.0
   ([docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md) §4). Слияние в `main` —
   только через PR и с решения владельца.

## 5. Где что лежит

| Что | Где |
|---|---|
| Контракт API | [docs/API/CONTRACT.md](docs/API/CONTRACT.md), OpenAPI — `/docs` работающего backend |
| Устройство подсистем | [docs/OPE/](docs/OPE/) (AI_GATEWAY, BLOCK_CODE_SYNC, STORAGE, EXECUTION_ENGINE, AGENTS_AND_APP_BUILDER) |
| Точки интеграции frontend | [frontend/src/README_FOUNDATION.md](frontend/src/README_FOUNDATION.md), [frontend/src/graph/README.md](frontend/src/graph/README.md) |
| Дизайн | [docs/DESIGN/handoff/](docs/DESIGN/handoff/), артборды `docs/DESIGN/artboards/` |
| Релизные материалы | [docs/RELEASE/](docs/RELEASE/); архивы — файлы проекта `blockcode-2.0/release/` (вне Git) |
| Скриншоты QA | `/mnt/project-files/blockcode-2.0/qa-screens` (в Git не входят; при локальном прогоне — `frontend/e2e/screens/`) |
| Исходные материалы | экспорт Base44 и дизайн — `/mnt/project-files/`, `/mnt/user-data/uploads/` (среда разработки, не в Git) |

## 6. Чего не делать

Не менять Git identity, не переписывать историю, не делать force push, не коммитить секреты и `.env`,
не создавать `LICENSE` без решения владельца, не объявлять 2.0.0 без выполнения раздела 47 (подробно — CLAUDE.md).
