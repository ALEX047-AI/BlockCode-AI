# HANDOFF — BlockCode AI 2.0 (инженерная передача работ)

Документ для инженера или ИИ-агента, который продолжает проект. Текущее состояние — [STATUS.md](STATUS.md),
история этапов — [docs/OPE/OPE_LOG.md](docs/OPE/OPE_LOG.md), правила работы — [CLAUDE.md](CLAUDE.md) и
[AGENTS.md](AGENTS.md).

## 1. Исходное положение

- Репозиторий `github.com/ALEX047-AI/BlockCode-AI`, ветка `development/blockcode-2.0` (в `origin`), `main` = `a6f5c3a`.
- Версия `2.0.0-rc.2` (2026-12-21). Этапы INIT…REL, OPE-005 и финальная итерация выполнены. CI зелёный на Linux
  и Windows, включая сборку и тихую установку exe. Итоговый комплект `BlockCode_AI_2_0_FINAL` (исходники, сборки,
  документация DOCX/PDF, презентация, исследование, материалы защиты, SHA256SUMS) — вне Git, см.
  [docs/FINAL/FINAL_ENGINEERING_REPORT.md](docs/FINAL/FINAL_ENGINEERING_REPORT.md).
- 2026-12-22…23: переработка интерфейса по плану из 11 этапов (коммиты `92e5cd5` … `d209dbe` и далее), только
  локально: push отвечает 403. Состояние и проверки — [STATUS.md](STATUS.md), [docs/QA/REDESIGN_QA.md](docs/QA/REDESIGN_QA.md).
  Block Studio теперь — `frontend/src/studios/ublocks` на модели `frontend/src/ub` (ADR-018).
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
# Полный список сценариев и порядок запуска после переработки — docs/QA/REDESIGN_QA.md.
scripts/test.sh e2e                # 8 скриптов, каждый на своём чистом каталоге данных и тестовом AI-провайдере
# или один скрипт вручную:
BLOCKCODE_DATA_DIR=$(mktemp -d) BLOCKCODE_ENABLE_TEST_PROVIDER=1 BLOCKCODE_STATIC_DIR=$PWD/frontend/dist \
  .venv/bin/python -m uvicorn blockcode.api.app:app --port 8781 &
(cd frontend && BC_URL=http://127.0.0.1:8781 node e2e/full-scenario.mjs)
```

Исследование: `cd backend && ../.venv/bin/python -m research.run_all --skip-baseline` (≈ 4 мин),
см. [docs/RESEARCH/RESEARCH_REPORT.md](docs/RESEARCH/RESEARCH_REPORT.md) §7.

## 3. Открытые проблемы

Полный перечень — [docs/FINAL/KNOWN_LIMITATIONS.md](docs/FINAL/KNOWN_LIMITATIONS.md). Кратко (2026-12-21):

| № | Состояние | Описание |
|---|---|---|
| L-01/L-02 | блокер (внешний) | реальная AI-генерация не проверена: ключ Mistral — 402; адаптеры проверены на имитации HTTP |
| L-03/L-04 | блокер (внешний) | нет ручной проверки GUI на Windows и проверки Windows 10, `scripts/*.ps1`; автоматизированная проверка установщика командами на Windows 11 Pro пройдена 2026-12-22 (L-03) |
| L-06 | блокер (внешний) | сайт и облако не опубликованы: домен, сервер, TLS, решение владельца |
| U2 | открыт, низкая | перенос строки документации меняет текст генератора |
| D-O3 | открыт, низкая | баннер «Backend недоступен» появляется только после серии повторов |
| SEC-11 | принят | нет контейнерной изоляции исполнения для каждого пользователя в облаке |
| R-01 | закрыт 2026-12-29 | мобильный экран блоков переведён на универсальный редактор (`a870bd6`) |
| A-01 | открыт | APK подписан отладочным ключом CI; для распространения нужен ключ владельца (docs/ANDROID.md); на реальном телефоне не проверен |
| W-01 | открыт | окно программы Windows проверено в CI (windows-latest); на ПК владельца не проверено |
| R-02 | открыт | старый код `frontend/src/studios/blocks` (Blockly) не удалён: на него опираются `sync/keepCodeBlock.ts` и тесты `sync.test.ts`, `code.test.ts` |
| R-03 | открыт | переработанный интерфейс не проверен вручную на Windows и реальных устройствах; CI на новых коммитах не запускался (push 403) |

Реестр технического долга — [docs/DEVELOPER_GUIDE/README.md](docs/DEVELOPER_GUIDE/README.md) §10, план — [ROADMAP.md](ROADMAP.md).

## 4. Следующие шаги (по порядку)

0. **Переработка интерфейса:** push `development/blockcode-2.0` (или `git fetch` из bundle), CI; приёмка
   владельцем; R-01 и R-02 из §3; затем сборка `rc.3` и повтор проверки установщика на Windows.
1. **Windows вручную:** установщик `BlockCode-AI-2.0.0-rc.2-windows-x64-setup.exe` из комплекта (`WINDOWS/installer/`)
   на Windows 11 и 10: установка, первый и повторный запуск, путь с пробелами и кириллицей, занятый порт,
   демонстрационная цепочка, удаление, работа без интернета. Результат — в `docs/QA/`.
2. **Живые AI-проверки** — только с ключом, разрешённым владельцем, и с его согласием на расходы:
   `backend/research/live_ai_acceptance.py` (бюджет запросов), затем Ollama на машине backend.
3. **Публикация** (решение владельца): `deploy/` и [docs/DEPLOYMENT_GUIDE.md](docs/DEPLOYMENT_GUIDE.md).
4. **Заполнить авторские места** «[заполняется авторами]» в документации и выступлении (вклад участников,
   образовательная организация, руководитель).
5. Решение владельца о версии 2.0.0, лицензии и слиянии в `main` (только через PR).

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
