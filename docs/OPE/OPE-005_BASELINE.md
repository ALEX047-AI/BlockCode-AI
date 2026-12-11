# OPE-005 — базовое состояние перед финальной итерацией (INIT-FINAL)

Дата фиксации: 2026-12-11. Документ описывает фактическое состояние перед этапами OPE-005 → RCM-FINAL →
QA-002 → UAT → REL-002 → MAINT. Сведения из отчёта rc.1 ниже перепроверены, источник проверки указан.

## 1. Репозиторий

| Параметр | Значение | Как проверено |
|---|---|---|
| Репозиторий | `github.com/ALEX047-AI/BlockCode-AI` (публичный) | `gh api repos/…` |
| Рабочая ветка | `development/blockcode-2.0`, HEAD `a6d1f93` = `origin` | `git ls-remote` |
| `main` | `a6f5c3a` (только README) | `git ls-remote` |
| Незакоммиченные изменения | нет | `git status` |
| Версия | `2.0.0-rc.1` (`backend/pyproject.toml` `2.0.0rc1`) | файлы версий |

## 2. Проверки на базовой точке

| Проверка | Результат | Источник |
|---|---|---|
| pytest (Linux, Python 3.13) | 489 passed, 2 skipped | локальный прогон 2026-12-11 |
| vitest | 34 файла, 379 тестов — passed | локальный прогон 2026-12-11 |
| CI на `a6d1f93` | прогон `48610483511`: Frontend, Backend ubuntu, Backend windows, Пакет linux, Пакет windows — success | GitHub Actions |
| `npm audit` | 4 уязвимости (2 moderate, 2 high), в т.ч. `dompurify <= 3.4.18` | `npm audit` |
| ESLint | в проекте не используется | `package.json` |
| RCM | 362 строки: VERIFIED 325, PARTIAL 24, IMPLEMENTED_NOT_VERIFIED 9, NOT_IMPLEMENTED 2, BLOCKED 2 | `REQUIREMENTS_MATRIX.csv` |

## 3. Что есть в продукте (rc.1)

- Project Hub, Onboarding, глобальные и проектные настройки.
- Студии: Block, Code, Architecture Map, Live Execution, AI & Agent Studio, App Builder.
- UPG `upg/1.1`, AI Gateway с 6 типами провайдеров, отдельное окно AI Connection Manager, AI Assistant,
  ревью changeset.
- Мобильная и планшетная оболочки, темы, ru/en.
- Упаковка PyInstaller + Inno Setup, CI.

Хранилище — SQLite. Таблицы: `projects`, `project_files`, `file_snapshots`, `project_revisions`,
`block_states`, `block_state_history`, `project_graphs`, `exec_runs`, `wf_workflows`, `wf_runs`, `wf_memory`,
`app_models`, `changesets`, `global_settings`, `ai_profiles`, `ai_state`, `ai_assignments`, `ai_model_cache`,
`ai_logs`, `ai_project_policy`.

## 4. Чего нет относительно финального задания (11.12.2026)

| Направление | Состояние на базовой точке |
|---|---|
| Public Website | отсутствует, SPA сразу открывает IDE |
| Cloud Platform, аккаунты, изоляция пользователей | отсутствуют. Однопользовательский локальный режим, данных о владельце в таблицах нет |
| Developer Center | только документы в репозитории |
| PWA | нет manifest и service worker |
| Формат `.bcproj.zip` | без workflows, моделей App Builder, ревизий и истории исполнения (RQ-033-03) |
| Пауза Live Execution | не реализована (RQ-022-02) |
| Реальная генерация AI | не проверялась. Проверены только бесплатные `GET /models`. 11.12 владелец разрешил до 100 коротких запросов через подключённый ключ Mistral |
| Систематическое сравнение с дизайном | нет (RQ-042-03, RQ-047-04) |
| THIRD_PARTY_NOTICES, SBOM | нет |
| Развёртывание | Dockerfile и docker-compose для одного контейнера. Reverse proxy, TLS, worker, резервного копирования нет |
| Ручная приёмка Windows | не проводилась |
| Подпись бинарников | нет сертификата, бинарники не подписаны |

## 5. Ограничения среды

- Облачный контейнер Linux без Windows и без PowerShell.
- Ollama недоступна.
- Домена, VPS и TLS-сертификата нет, развёртывание в интернет не выполняется.
- Почтового сервиса нет.
