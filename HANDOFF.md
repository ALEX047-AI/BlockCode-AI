# HANDOFF — BlockCode AI 2.0 (инженерная передача работ)

Документ для инженера или ИИ-агента, который продолжает проект. Текущее состояние — [STATUS.md](STATUS.md),
история этапов — [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md), правила работы — [CLAUDE.md](CLAUDE.md) и
[AGENTS.md](AGENTS.md).

## 1. Исходное положение

- Репозиторий `github.com/ALEX047-AI/blockcode-ai`, ветка `development/blockcode-2.0`, HEAD `6e254f0` (в `origin`).
  Документация и скрипты этапа MAINT лежат в рабочем дереве **без коммита** (список — STATUS.md).
- Версия `2.0.0-rc.1`. Код всех подсистем готов, на Linux тесты зелёные, CI на Windows — красный.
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
| D-O2 | высокая (релиз) | **открыт, причина изменилась** | Ruff в CI теперь проходит. Ubuntu и Frontend зелёные (прогон 48595848192). Backend на `windows-latest` падает: `UnicodeDecodeError: 'charmap'` при сборе `tests/test_blocks_import.py`, потому что фикстуры читаются через `read_text()` без `encoding`. То же есть в `tests/test_blocks_generate.py:45–57,148,155` и `tests/test_appbuilder_export.py:57`. Задание «Пакет» поэтому не запускалось, `.exe` и установщик не собраны |
| D-O3 | низкая | открыт | баннер «Backend недоступен» появляется только после серии повторов (до ~30 с) |
| D-O4 | низкая | открыт (не дефект кода) | русский текст в пользовательских данных шаблонов в en-интерфейсе |
| D-O5 | низкая | открыт | ключ Fernet лежит рядом с `ai_secrets.enc` (оба 0600) |
| D-O6 | инфо | документирован | `str.format`/`format()` недоступны в песочнице (EXECUTION_ENGINE.md) |
| D-O7 | инфо | открыт | BC-TC-030…033, 089, 090 проверены только на имитации HTTP; живые тесты (`BLOCKCODE_LIVE_TESTS=1`) не запускались |

Реестр технического долга (TD-1…TD-20) — в [docs/DEVELOPER_GUIDE/README.md](docs/DEVELOPER_GUIDE/README.md) §10.

## 4. Следующие шаги (по порядку)

1. **Исправить D-O2.** Добавить `encoding="utf-8"` во все `read_text()`/`open()` текстовых фикстур в
   `backend/tests/` (см. строки выше). Прогнать `scripts/test.sh backend`.
2. **Закоммитить** работу этапа MAINT и исправление (только с разрешения владельца; сообщения на русском;
   без секретов; см. CONTRIBUTING.md). Предлагаемое разбиение:
   - `Документация: README, паспорт, архитектура, статус, handoff, ADR, RCM и руководства`;
   - `Сборка: скрипты установки, запуска и тестов, lock-файлы backend, .env.example, Docker`;
   - `Тесты: явная кодировка UTF-8 при чтении фикстур (CI Windows)`.
3. **CI:** дождаться зелёного прогона на обеих ОС и задания «Пакет». Скачать артефакты `blockcode-ai-windows`
   и `blockcode-ai-linux`, проверить `SHA256SUMS-*.txt`.
4. **Windows вручную:** установщик `BlockCode-AI-2.0.0-rc.1-windows-x64-setup.exe`, запуск, `--self-test`,
   Live Execution (на Windows песочница без rlimit), `scripts/*.ps1`. Записать результат в `docs/QA/`.
5. **Релизные материалы (раздел 46):** `BlockCode_AI_2_0_FULL.zip` (исходники без node_modules, venv, кешей,
   `dist/`, `build/`), `_PATCH.zip` (относительно `a6f5c3a`, исходной версии `main`), `_Release.zip`
   (frontend/dist + backend + скрипты + документация или пакеты CI), SHA-256, проверка целостности каждого архива.
6. **Живые AI-проверки** — только при наличии разрешённых ключей и согласия владельца на расходы:
   `BLOCKCODE_LIVE_TESTS=1 pytest tests/test_ai_live.py -m live` (только бесплатные списки моделей), затем
   ручная проверка чата через AICM. Ollama — на машине backend.
7. Повторить RCM ([REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv)) и решить вопрос о версии 2.0.0
   ([docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md](docs/RELEASE/RELEASE_NOTES_2.0.0-rc.1.md) §4).

## 5. Где что лежит

| Что | Где |
|---|---|
| Контракт API | [docs/API/CONTRACT.md](docs/API/CONTRACT.md), OpenAPI — `/docs` работающего backend |
| Устройство подсистем | [docs/OPE/](docs/OPE/) (AI_GATEWAY, BLOCK_CODE_SYNC, STORAGE, EXECUTION_ENGINE, AGENTS_AND_APP_BUILDER) |
| Точки интеграции frontend | [frontend/src/README_FOUNDATION.md](frontend/src/README_FOUNDATION.md), [frontend/src/graph/README.md](frontend/src/graph/README.md) |
| Дизайн | [docs/DESIGN/handoff/](docs/DESIGN/handoff/), артборды `docs/DESIGN/artboards/` |
| Скриншоты QA | `/mnt/project-files/blockcode-2.0/qa-screens` (в Git не входят; при локальном прогоне — `frontend/e2e/screens/`) |
| Исходные материалы | экспорт Base44 и дизайн — `/mnt/project-files/`, `/mnt/user-data/uploads/` (среда разработки, не в Git) |

## 6. Чего не делать

Не менять Git identity, не переписывать историю, не делать force push, не коммитить секреты и `.env`,
не создавать `LICENSE` без решения владельца, не объявлять 2.0.0 без выполнения раздела 47 (подробно — CLAUDE.md).
