# OPE-005. Развёртывание и desktop — отчёт исполнителя

Ветка `ope005/deploy` (от `development/blockcode-2.0` после слияния ope005/design). Дата: 2026-12-11.
Руководство: [docs/DEPLOYMENT_GUIDE.md](../DEPLOYMENT_GUIDE.md). Решение по исполнению кода:
[ADR-017](../DECISIONS/ADR-017-execution-in-backend-container.md).

Статус: **облачный пакет готов к развёртыванию** и проверен на локальном Docker. **Развёртывание в интернете —
BLOCKED**: нет сервера, домена и разрешения владельца.

## 1. Что сделано

### A. Пакет облачного развёртывания (`deploy/`)

| Файл | Содержание |
|---|---|
| `deploy/compose.yaml` | `proxy` (Caddy 2.11, uid 10002, порты 8080/8443 внутри), `backend` (cloud, uid 10001, `read_only`, `cap_drop: ALL`, `no-new-privileges`, лимиты `cpus`/`memory`/`pids`, `ulimits nofile`, tmpfs `/tmp`, том `data`, секрет `blockcode_secrets_key` → `BLOCKCODE_SECRETS_KEY_FILE`, `--proxy-headers`, `BLOCKCODE_COOKIE_SECURE=1`, порт не публикуется), `backup` (без сети, тома `data`+`backups`); сети `edge`/`internal` (internal: true)/`egress`; healthcheck всех сервисов; журналы json-file с ротацией |
| `deploy/compose.no-egress.yaml` | backend без выхода в интернет |
| `deploy/proxy/Dockerfile`, `Caddyfile.single`, `Caddyfile.subdomains`, `common.caddy` | сборка IDE (`VITE_BASE`) и сайта в образе прокси; TLS (свои сертификаты / ACME / internal); HTTP→HTTPS 308; HSTS, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy; только `/api/*` на backend (Swagger закрыт); SPA-fallback IDE; `/downloads/` |
| `deploy/backup/backup-loop.sh` | `admin backup` → `verify-backup` → ротация `BACKUP_KEEP`; `--once`, `--check` (healthcheck) |
| `deploy/.env.example` | все параметры без секретов и тестовых паролей; домен-пример `blockcode-ai.example` |
| `deploy/smoke.sh` | 23 проверки через прокси по HTTPS с проверкой сертификата |
| `Dockerfile` | цели `backend` (без статики) и `app` (как раньше, для `docker-compose.yml`); `BASE_REGISTRY` для зеркала; каталог `/backups`; healthcheck по `/api/ready` |
| `backend/blockcode/api/app.py`, `docs/API/CONTRACT.md` §0 | `GET /api/ready`, `GET /api/v2/ready`: 200 `ready` / 503 `not_ready` с `checks` (data_dir, database, static) — публичны в cloud |
| `backend/blockcode/core/sandbox.py` | Linux: `oom_score_adj=1000` в процессе песочницы (OOM завершает программу пользователя, а не сервер) |
| `docs/DECISIONS/ADR-017-…` | отдельный execution worker в 2.0 не вводится: обоснование, меры контейнера, ограничения, условия пересмотра |

### B. Доменная архитектура

Адреса только из `deploy/.env` (переменные контейнера прокси и аргументы сборки IDE/сайта); раскладки `single`
(сайт `/`, IDE `/app/`, API `/api/`) и `subdomains` (`SITE_HOST`/`APP_HOST`/`API_HOST`/`DOCS_HOST`). IDE и API —
один источник в обоих вариантах: CORS выключен, `ALLOWED_HOSTS` = публичные хосты + loopback, cookie без `Domain`,
`Secure`. Документация — DEPLOYMENT_GUIDE §4.

### C. Desktop (`packaging/launcher.py`, `packaging/windows/installer.iss`)

- `--data-dir` (> `BLOCKCODE_DATA_DIR` > `~/.blockcode`), проверка записи с понятным сообщением (код 3).
- Занятый порт: уже запущенный BlockCode AI — открывается он (второй сервер не стартует); другая программа —
  свободный порт с сообщением; `--strict-port` — сообщение и код 2. POSIX: порт в TIME_WAIT считается свободным
  (как у uvicorn), Windows: проверка с `SO_EXCLUSIVEADDRUSE`.
- Остановка: SIGTERM/Ctrl+C → штатная остановка uvicorn (до 10 с), затем `stop_children()` завершает дочерние
  процессы песочницы; Windows — Job `KILL_ON_JOB_CLOSE` (дети завершаются и при аварийном завершении).
- `--self-test`: health, ready, IDE, сайт (если в сборке), проект, запуск кода (`сумма 10`), экспорт архива +
  проверка zip, импорт, чтение файла импортированного проекта, удаление созданных проектов, остановка сервера,
  удаление временного каталога данных; `--persist-check` — проект-метка для проверки повторного запуска.
- Вывод в консоль с `errors=backslashreplace` (кириллица в консоли без UTF-8 не роняет процесс).
- Inno Setup: `UsePreviousAppDir`, `CloseApplications`, только x64, правило данных при удалении (данные вне
  `{app}` сохраняются).

### D. CI (`.github/workflows/ci.yml`)

- backend: добавлен `mypy --platform win32`.
- package (Windows, Linux): платформа и glibc; self-test во временном каталоге; self-test с
  `BLOCKCODE_DATA_DIR` «с пробелом и кириллицей» дважды (`persist=created` → `persist=found`); занятый порт с
  `--strict-port` → код 2; Windows: тихая установка в `…\Программы тест\BlockCode AI`, self-test установленного
  exe ×2, установка поверх, self-test, тихое удаление, проверка «exe удалён, `blockcode.db` пользователя на месте»;
  портативный zip распаковывается в каталог с пробелом и кириллицей и проходит self-test; контрольные суммы без
  `|| true` (ошибка — провал job).
- `deploy-smoke` «Развёртывание (смоук)»: самоподписанный сертификат (openssl), ключ секретов, `docker compose
  config`, `up --build --wait`, `deploy/smoke.sh` с `SMOKE_CACERT`, журналы, `down -v`.
- `release-materials` «Релизные материалы» (только `workflow_dispatch`, после package, deploy-smoke, audit, docs):
  артефакты пакетов + `git archive` исходников, единый `SHA256SUMS` с `sha256sum -c`, загрузка артефакта
  workflow. Релиз на GitHub не создаётся.
- Полнота: backend (ruff, mypy ×2, pytest; Linux+Windows), frontend (tsc, lint, vitest, tokens, build), сайт
  (vitest, build, ссылки, токены), аудит (npm audit high, pip-audit), документация (ссылки), пакеты, self-test,
  контрольные суммы, смоук развёртывания — присутствуют. Проверки не ослаблялись.

## 2. Проверки и фактические результаты (локально, Linux x86-64, glibc 2.39)

| Проверка | Команда | Результат |
|---|---|---|
| pytest (весь backend) | `cd backend && ../.venv/bin/python -m pytest -p no:cacheprovider -o addopts= -q` | **1023 passed, 3 skipped** |
| новые тесты | `tests/test_deploy_ready.py`, `tests/test_launcher.py` | 7 + 10 passed |
| ruff | `.venv/bin/python -m ruff check backend` (и `packaging`) | All checks passed |
| mypy | `mypy blockcode`, `mypy blockcode --platform win32` | Success, 81 файл ×2 |
| mypy лаунчера | `MYPYPATH=backend mypy --strict packaging/launcher.py` (linux и win32) | ошибок в launcher.py нет |
| ссылки Markdown | `python scripts/check_md_links.py` | 74 файла, 0 битых |
| compose | `docker compose -f deploy/compose.yaml --env-file deploy/.env config -q` | OK |
| Caddyfile.subdomains | `caddy validate` в образе прокси с 4 поддоменами | Valid configuration |
| стек + смоук, TLS `internal` | `up -d`, `deploy/smoke.sh` | **23 проверки пройдены** |
| стек + смоук, самоподписанный сертификат (как в CI) | `up -d --wait`, `SMOKE_CACERT=deploy/certs/fullchain.pem deploy/smoke.sh` | **23 проверки пройдены** |
| усиление контейнера | `docker inspect`, `/proc/1/status` | ReadonlyRootfs=true, Memory=2 ГБ, PidsLimit=256, NanoCpus=2e9, uid 10001, CapEff=0, NoNewPrivs=1; запись в `/app` — Read-only file system |
| PyInstaller Linux | `python packaging/build.py --version 2.0.0-rc.1` | собран `dist/BlockCode-AI-2.0.0-rc.1-linux-x64.zip` |
| self-test собранного exe | zip распакован в `/tmp/Портативная версия/BlockCode AI`, данные в `…/данные bc`, два запуска `--persist-check` | SELF-TEST OK ×2, `persist=created` → `persist=found`, site OK; без каталога данных — временный удалён |
| остановка собранного exe | SIGTERM | код 0, «BlockCode AI остановлен» |

Особенность окружения проверки: контейнерам сборки нужен корневой сертификат прокси песочницы, поэтому образы
локально собирались временной копией Dockerfile с `--mount=type=bind,from=ca` (`PIP_CERT`, `NODE_EXTRA_CA_CERTS`)
вне репозитория; содержимое образов то же. В CI (GitHub runners) сборка идёт по Dockerfile из репозитория.

## 3. Не проверено локально

- Все Windows-шаги CI: сборка exe, Inno Setup, тихая установка/обновление/удаление, Job `KILL_ON_JOB_CLOSE`,
  `SO_EXCLUSIVEADDRUSE`, кириллица в консоли Windows. Push не выполнялся — CI на новой версии workflow не запускался
  (включая `deploy-smoke` и `release-materials`; SHA `actions/download-artifact` v4.1.8 сверен через `git ls-remote`).
- ACME-сертификат (нужны публичный DNS и порты 80/443) и раскладка `subdomains` на работающем стеке (проверена только
  валидация конфигурации Caddy).
- Развёртывание в интернете — BLOCKED (нет VPS/домена/разрешения владельца).
- Подпись кода: бинарники не подписаны (сертификата нет); документировано.
- Ротация ключа секретов между двумя внешними ключами не автоматизирована (пользователи вводят AI-ключи заново) — документировано.

## 4. Ограничения

- Один экземпляр backend (ADR-016); песочница делит CPU/память контейнера с сервером (ADR-017).
- Нет seccomp/namespaces для процесса песочницы; изоляция — интерпретатор без опасных API + лимиты (ADR-013/017).
- Linux-сборка требует glibc не старше, чем у сборочного runner-а.
- `deploy/smoke.sh` останавливает backend и откатывает данные к сделанной им копии — только для тестового стенда.

## 5. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| DEP-01 | Production Compose: прокси TLS, backend cloud (non-root, read-only, лимиты, no-new-privileges), постоянный том, ключ секретов отдельным секретом | Готово к развёртыванию | `deploy/compose.yaml`; смоук 23/23 (internal и самоподписанный) |
| DEP-02 | Сайт `/`, IDE `/app/`, API `/api/`; поддомены конфигурацией | Готово (single проверен смоуком; subdomains — валидация Caddy) | `deploy/proxy/*`, DEPLOYMENT_GUIDE §4 |
| DEP-03 | Health/readiness/startup checks | Готово | `/api/ready` (CONTRACT §0), `test_deploy_ready.py` 7 passed, healthcheck в compose |
| DEP-04 | Резервное копирование по расписанию с проверкой и ротацией; восстановление | Готово | `backup-loop.sh`; смоук: копия → восстановление |
| DEP-05 | Execution worker | Решение: не вводится в 2.0 | ADR-017 |
| DEP-06 | Инструкции: установка, миграции, бэкап, восстановление, обновление, откат, ротация секретов | Готово | docs/DEPLOYMENT_GUIDE.md |
| DEP-07 | Развёртывание в интернете | BLOCKED | нет VPS/домена/разрешения владельца |
| DSK-01 | Лаунчер: остановка и дочерние процессы, занятый порт, каталог данных, пробелы/кириллица, повторный запуск | Готово (Linux проверен; Windows — в CI, не запускался) | `test_launcher.py` 10 passed; self-test собранного Linux-пакета |
| DSK-02 | Расширенный `--self-test` | Готово | `packaging/launcher.py`, self-test собранного пакета OK |
| DSK-03 | CI: тихая установка/обновление/удаление Windows, портативные zip, правило данных | Реализовано, не запускалось | `.github/workflows/ci.yml` job package |
| CI-01 | CI-job «Развёртывание (смоук)» | Реализовано, не запускалось в CI (локально тот же сценарий пройден) | job `deploy-smoke` |
| CI-02 | «Релизные материалы» без публикации релиза | Реализовано, не запускалось | job `release-materials` |

## 6. Идеи для 2.1

- Отдельный execution worker с gVisor и `--network none` (ADR-017, пересмотр).
- Перешифрование секретов AI при ротации внешнего ключа (`admin rotate-secrets-key --old-key-file`).
- Подпись кода Windows и проверка подписи в CI; пакет AppImage/deb для Linux.
- Выгрузка резервных копий во внешнее хранилище (S3-совместимое) из сервиса backup.
