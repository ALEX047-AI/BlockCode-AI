# OPE-005 — облачный многопользовательский режим, учётные записи и изоляция данных

Исполнитель «Облако», ветка `ope005/cloud`, дата 2026-12-11. Базовая точка — `446c049`
([OPE-005_BASELINE.md](OPE-005_BASELINE.md)). Отчёт содержит только результаты, подтверждённые кодом
и прогонами в этом worktree. Это внутренняя проверка, не внешний аудит.

## 1. Что сделано

### 1.1. Режимы LOCAL / CLOUD
- `BLOCKCODE_MODE=local|cloud` (`backend/blockcode/config.py`; неизвестное значение — ошибка запуска).
- **local** (по умолчанию): один неявный пользователь `local`, входа нет, поведение rc.1. Все 489 тестов
  rc.1 проходят без изменений.
- **cloud**: `AuthMiddleware` (`accounts/middleware.py`) требует сессию для всех `/api/*`, включая legacy
  `POST /api/analyze` и `POST /api/execute`, кроме `GET /api/health`, `GET /api/v2/health`, `/api/ready`,
  `/api/v2/ready`, `GET /api/v2/system` и `/api/v2/auth/*` → иначе 401 `auth_required`.
- `GET /api/v2/system` сообщает режим, пользователя, возможности (`registration`, `password_reset_email`
  только при SMTP, `email_verification: false`, `test_provider`, AI-сеть), квоты и проигнорированные параметры.

### 1.2. Учётные записи (`backend/blockcode/accounts/`, `api/routes_auth.py`)
Регистрация, вход, выход, профиль (имя), смена пароля, список и отзыв сессий, удаление учётной записи с
подтверждением паролем (все данные — одной транзакцией), экспорт данных (zip: `account.json`,
`settings.json`, `ai_profiles.json` без ключей и `key_ref`, `projects/<pid>.bcproj.zip` через существующий
`storage.archive.export_project`). Пароли — Argon2id (`argon2-cffi>=23.1`, добавлен в `backend/pyproject.toml`,
`backend/requirements.lock`: `argon2-cffi==25.1.0`, `argon2-cffi-bindings==26.2.0` — из `pip` того же
окружения, как сделаны lock-файлы). Собственной криптографии нет.

### 1.3. Безопасность сессий
- Токен 256 бит (`secrets.token_urlsafe(32)`), в БД только SHA-256; cookie `bc_session` HttpOnly,
  SameSite=Lax, Path=/, Secure — `BLOCKCODE_COOKIE_SECURE` (`auto` по схеме запроса / `1` / `0`).
- Каждый вход создаёт новую сессию, сессия из прежней cookie отзывается (фиксация); срок бездействия со
  скользящим продлением (не чаще раза в минуту) и абсолютный срок; выход отзывает сессию; смена пароля
  отзывает прочие сессии, сброс пароля — все.
- Ограничение попыток: неудачные входы по аккаунту и по IP, регистрации и запросы сброса по IP (таблица
  `auth_attempts`), 429 `rate_limited` с `details.retry_after`; успешный вход сбрасывает счётчик аккаунта.
- CSRF: Origin guard ADR-015 срабатывает раньше и для cookie-сессии (тест
  `test_csrf_double_submit`). Добавлен double-submit токен, привязанный к сессии: cookie `bc_csrf` +
  заголовок `X-CSRF-Token`, в БД — хеш; без него изменяющий запрос → 403 `csrf_failed`.
- Пароли и токены не логируются и не попадают в БД в открытом виде (`test_session_secrets_not_stored_in_clear`).

### 1.4. Восстановление доступа
- Почтового сервиса нет. Без `BLOCKCODE_SMTP_HOST`/`BLOCKCODE_SMTP_FROM` `POST /auth/password-reset/request`
  → 503 `email_unavailable`; страница `/reset` показывает «Восстановление по почте недоступно» и инструкцию
  для администратора, формы отправки письма нет.
- `python -m blockcode.admin reset-password --email …` выдаёт одноразовый токен (срок
  `BLOCKCODE_RESET_TTL_MINUTES`, в БД — хеш, новый токен аннулирует прежние); страница `/reset?token=` и
  `POST /auth/password-reset/confirm`.
- SMTP-отправка (`accounts/mail.py`, STARTTLS, логин) — только при заданных переменных; проверена на
  подменённом `smtplib.SMTP`. Реальный SMTP-сервер не проверялся. Подтверждение email не реализовано и не
  изображается (`features.email_verification=false`).
- Прочие команды CLI: `create-user` (пароль без эха или `--password-stdin`), `list-users`,
  `assign-local-data` (передать данные локального режима пользователю облака), `backup`, `verify-backup`, `restore`.

### 1.5. Изоляция данных
- Владелец: `projects.owner_id`, `ai_profiles.owner_id`, `ai_logs.owner_id`; новые таблицы
  `user_settings`, `ai_user_state`, `ai_user_assignments` (составной ключ с владельцем). Changesets,
  workflows, запуски, модели App Builder, блоки, графы, AI-политика — через проект.
- Миграции через `register_schema` (`projects_owner`, `ai_owner`, `user_settings`, `accounts`):
  `ALTER TABLE … ADD COLUMN owner_id … DEFAULT 'local'`, копирование `global_settings`, `ai_state`,
  `ai_assignments` локальному пользователю. Прежние таблицы и данные не удаляются
  (`test_rc1_database_migrates_to_local_user`).
- `accounts/context.py`: пользователь операции в `contextvars`; в облаке без пользователя — `NoUserContext`
  (fail closed). Потоки маршрутов (SSE-запуск, фоновые workflow) получают копию контекста (`spawn_context`).
- Единая проверка `accounts/access.enforce_ownership` подключена ко всем роутерам `/api/v2` (`app.py`):
  `pid`, `rid` (запуск workflow), `profile_id`, `request_id` (активный AI-запрос), `run_id` без проекта
  (активный запуск); дочерние параметры (`cid`, `wid`, `run_id`, `snapshot_id`, `edge_id`) — только вместе с
  `pid`. Чужой ресурс → 404; в облаке несуществующий проект → 404 до маршрута (нельзя создать данные
  «внутри» чужого будущего идентификатора). Списки и «Входящие» фильтруются по владельцу.

### 1.6. Ограничения ресурсов (cloud)
Квоты через env: `BLOCKCODE_QUOTA_PROJECTS` (50), `…_PROJECT_BYTES` (20 МиБ), `…_FILE_BYTES` (1 МиБ),
`…_RUNS_PER_MINUTE` (30), `…_CONCURRENT_RUNS` (2). Запуски считаются в `/execute`, запусках проекта
(recorded и SSE) и legacy `/api/execute`. В облаке `ALLOW_LOOPBACK_AI`, `ALLOW_PRIVATE_AI`,
`ENABLE_TEST_PROVIDER` принудительно выключены (и перечислены в `ignored_settings`), `netpolicy` отклоняет
loopback и частные сети для любого типа профиля с пояснением «это сервер BlockCode, а не ваш компьютер»,
в том числе после DNS-разрешения.

### 1.7. Резервное копирование
`storage/backup.py`, `python -m blockcode.admin backup|verify-backup|restore`: копия SQLite через backup API
(под общей блокировкой БД), `ai_secrets.enc`; `ai_secrets.key` — только с `--include-secrets-key`
(предупреждение в CLI и SECURITY.md: храните ключ отдельно). Восстановление проверяет манифест, состав,
SHA-256, `PRAGMA integrity_check`, наличие `schema_meta`; без `--force` не заменяет базу; прежние файлы
переносятся в `pre-restore-<время>/`; ключ шифрования остаётся на месте, если в архиве его нет.

### 1.8. PostgreSQL
[ADR-016](../DECISIONS/ADR-016-cloud-storage-sqlite-vs-postgresql.md): для 2.0 — SQLite, один процесс backend;
описаны пределы масштабирования и путь миграции через слой репозиториев. Половинчатой поддержки
PostgreSQL нет.

### 1.9. Frontend IDE (`frontend/src/account/`)
- Маршруты `/login`, `/register`, `/reset`, `/account`; `SystemGate` загружает режим, в облаке без сессии —
  переход на `/login?next=…` (только внутренние адреса), в local страницы входа ведут в Hub.
- `api/session.ts`: `X-CSRF-Token` из cookie для изменяющих запросов (`http.ts`, `sse.ts`, загрузка импорта
  XHR, `settingsSync` keepalive); 401 `auth_required` → переход ко входу с пометкой «Сессия завершена».
- Вход, регистрация и выход перезагружают приложение: кэш запросов и сторы следующего пользователя чистые.
- Индикатор пользователя и выход: TopBar, планшетная шапка, экран проектов мобильной оболочки.
- Строки ru/en — пространство имён `bcaccount`; только токены дизайн-системы.

### 1.10. Документация
`docs/API/CONTRACT.md` (§0 режимы, изоляция, квоты; §4 сеть AI в облаке; §7; §8 интерфейсы `accounts`;
новый §9), `SECURITY.md` — раздел «Аккаунты и облачный режим (OPE-005)», ADR-016 и строка в
`docs/DECISIONS/README.md`, облачные переменные в `.env.example`.

## 2. Изменённые и новые файлы

Новые: `backend/blockcode/accounts/{__init__,context,store,passwords,service,middleware,access,quotas,mail}.py`,
`backend/blockcode/api/routes_auth.py`, `backend/blockcode/admin.py`, `backend/blockcode/storage/backup.py`,
`backend/tests/{test_accounts,test_accounts_isolation,test_cloud_mode}.py`, `backend/tests/cloud/{conftest,test_cloud_api}.py`,
`frontend/src/account/{auth,AuthGate,AuthPages,AccountPage,UserMenu,i18n,strings}.ts(x)`, `account.css`,
`account.test.tsx`, `frontend/src/api/session.ts`, `frontend/e2e/cloud-accounts.mjs`, ADR-016, этот отчёт.

Изменённые: `backend/blockcode/config.py`, `api/app.py`, `api/routes_exec.py`, `storage/projects.py`,
`storage/settings.py`, `ai/profiles.py`, `ai/gateway.py`, `ai/netpolicy.py`, `execution/runs.py`,
`workflows/engine.py`, `backend/pyproject.toml`, `backend/requirements.lock`, `backend/tests/conftest.py`
(только добавлены фикстуры облака), `frontend/src/App.tsx`, `api/http.ts`, `api/sse.ts`, `api/types.ts`,
`shell/TopBar.tsx`, `tablet/TabletShell.tsx`, `mobile/screens/Projects.tsx`, `state/settingsSync.ts`,
`scripts/test.sh` (e2e `cloud-accounts` в режиме cloud, порт `E2E_PORT`), `packaging/build.py` (сбор
argon2 для PyInstaller), `docs/API/CONTRACT.md`, `SECURITY.md`, `docs/DECISIONS/README.md`, `.env.example`.

## 3. Проверки (фактические результаты, Linux, Python 3.13, 2026-12-11)

| Команда | Результат |
|---|---|
| `.venv/bin/python -m ruff check backend` | All checks passed |
| `(cd backend && ../.venv/bin/python -m mypy blockcode)` | Success: no issues found in 78 source files |
| `… mypy blockcode --platform win32` | Success: no issues found in 78 source files |
| `(cd backend && ../.venv/bin/python -m pytest -p no:cacheprovider -o addopts= -q)` | **646 passed, 2 skipped** (rc.1: 489 passed, 2 skipped; новые — 157) |
| из них `tests/test_accounts.py` | 27 passed |
| `tests/test_accounts_isolation.py` (IDOR по 9 типам ресурсов + обход таблицы маршрутов) | 13 passed |
| `tests/test_cloud_mode.py` (квоты, сеть AI, миграция rc.1, backup/restore) | 23 passed |
| `tests/cloud/` (ключевые API-тесты rc.1 в режиме cloud с вошедшим пользователем) | 94 passed |
| `(cd frontend && npx tsc -b)` | без ошибок |
| `npx vitest run` | **35 файлов, 395 тестов** passed (rc.1: 34 / 379; `account.test.tsx` — 16) |
| `npm run check:tokens` | ок (289 файлов) |
| `npx vite build` | ок |
| e2e `cloud-accounts.mjs` (production-сборка, `BLOCKCODE_MODE=cloud`) | 7 шагов ok, ошибок страницы нет |
| e2e rc.1 в local (`E2E_PORT=8813 scripts/test.sh e2e`) | 9 из 9 сценариев прошли, код 0 (§3.1) |

`tests/cloud/test_cloud_api.py` импортирует без изменений тесты `test_analysis_api`, `test_blocks_api`,
`test_changesets`, `test_exec_api`, `test_import_export`, `test_legacy_api`, `test_projects_api`,
`test_storage_settings`, `test_workflows_api`, `test_appbuilder` (97 функций). Исключены 3 с намеренно иным
поведением в облаке (обоснование в файле): запуск в потоке без контекста пользователя, «входящие» без
проекта-владельца, 422 вместо 404 для некорректного slug. `test_ai_api` в облаке не прогоняется: он
построен на тестовом провайдере и loopback, которые в облаке запрещены (это проверено отдельно).

Тест полноты таблицы маршрутов (`test_every_route_param_is_covered`) перечисляет маршруты через схему
OpenAPI: в установленной FastAPI 0.166 вложенные роутеры подключаются лениво и `app.routes` не содержит
`APIRoute` для `/api/v2`. Обход `test_route_table_foreign_ids_give_404` вызывает от имени B каждый метод
каждого маршрута с параметрами пути (более 60 вызовов) с идентификаторами ресурсов A и требует 404.

### 3.1. E2E в локальном режиме
Команда `E2E_PORT=8813 scripts/test.sh e2e` на production-сборке: все 9 сценариев прошли, код
выхода 0 — foundation-smoke, studios-code-blocks, studios-map-exec, studios-agents-app, ai, mobile-tablet,
full-scenario, visual-qa (переполнение, метрики, фокус BC-TC-071, контраст BC-TC-072, локализация BC-TC-070,
консоль без ошибок) — в режиме local, и cloud-accounts (7 шагов) — с `BLOCKCODE_MODE=cloud`.
Итоговая строка скрипта: «Проверки пройдены».

## 4. Что не проверено

- Реальная отправка почты через SMTP (только подменённый `smtplib.SMTP`).
- Развёртывание в интернет за HTTPS-прокси, `Secure`-cookie в браузере по https (проверено только
  на уровне ответа сервера: `test_secure_cookie_setting`), `--proxy-headers`.
- Сборка exe с argon2 (PyInstaller в этом окружении не запускался); в локальном режиме argon2 не
  импортируется при старте, поэтому настольная сборка без него продолжит работать.
- Нагрузочное тестирование облачного режима; замеры в ADR-016 — порядок величин одного процесса.
- Windows: тесты облачного режима на Windows не запускались.

## 5. Ограничения

- Один процесс backend (SQLite, счётчики квот запусков в памяти; сбрасываются при перезапуске) — ADR-016.
- Песочница — отдельный процесс с лимитами, без изоляции уровня контейнера между пользователями; для
  публичного сервиса с недоверенными пользователями нужна дополнительная изоляция исполнения.
- Идентификаторы проектов глобально уникальны: создание проекта с явным `id`, занятым другим
  пользователем, даёт 409 `project_exists` (факт занятости раскрывается, содержимое — нет). Регистрация
  сообщает, что email занят (`email_taken`) — неизбежно для открытой регистрации.
- Нет подтверждения email и двухфакторной аутентификации.
- Секреты AI-профилей удалённого пользователя удаляются после фиксации транзакции БД (файл вне SQLite).
- `/docs` и `/openapi.json` в облаке доступны без входа (описание API без пользовательских данных).
- В облачном режиме данные, созданные в локальном режиме (владелец `local`), недоступны, пока
  администратор не передаст их командой `assign-local-data`.

## 6. Предлагаемые строки RCM

| ID | Описание | Статус | Доказательство |
|---|---|---|---|
| RQ-CLOUD-01 | Режимы LOCAL/CLOUD, `GET /api/v2/system`, в cloud все API кроме health/ready/system/auth требуют сессию | VERIFIED | `test_cloud_requires_session`, `test_local_mode_has_no_login`, e2e `cloud-accounts` |
| RQ-CLOUD-02 | Регистрация, вход, выход, профиль, смена пароля, сессии и их отзыв | VERIFIED | `test_register_login_logout_cycle`, `test_profile_password_and_sessions` |
| RQ-CLOUD-03 | Пароли Argon2id (argon2-cffi), lock-файлы обновлены | VERIFIED | `test_argon2id_hash_and_policy`, `backend/requirements.lock` |
| RQ-CLOUD-04 | Сессии: хеш токена, HttpOnly/SameSite/Secure, новая сессия при входе, истечение и скользящее продление | VERIFIED | `test_session_secrets_not_stored_in_clear`, `test_secure_cookie_setting`, `test_login_creates_new_session_fixation`, `test_session_expiry_and_sliding_renewal` |
| RQ-CLOUD-05 | Ограничение попыток входа/регистрации по аккаунту и IP | VERIFIED | `test_login_rate_limit_per_account`, `…_per_ip`, `test_register_rate_limit_per_ip` |
| RQ-CLOUD-06 | CSRF для cookie-сессии: Origin guard + double-submit токен | VERIFIED | `test_csrf_double_submit`, e2e (запрос без CSRF → 403) |
| RQ-CLOUD-07 | Восстановление: честное «почта не настроена», одноразовый токен администратора, SMTP только при настройке | VERIFIED (SMTP — на подмене) | `test_password_reset_without_smtp_is_honest`, `test_admin_reset_token_flow`, `test_reset_token_expires`, `test_smtp_*` |
| RQ-CLOUD-08 | Изоляция данных пользователей, 404 на чужие ресурсы по всем типам и маршрутам | VERIFIED | `test_accounts_isolation.py` (13), e2e |
| RQ-CLOUD-09 | Миграция данных rc.1 локальному пользователю без удаления | VERIFIED | `test_rc1_database_migrates_to_local_user` |
| RQ-CLOUD-10 | Удаление аккаунта транзакционно; экспорт данных без ключей | VERIFIED | `test_delete_account_removes_all_user_data`, `test_delete_account_is_transactional`, `test_export_user_data` |
| RQ-CLOUD-11 | Квоты cloud: проекты, размер проекта/файла, частота и одновременность запусков | VERIFIED | `test_project_count_quota`, `test_project_and_file_size_quota`, `test_run_rate_and_concurrency_quota` |
| RQ-CLOUD-12 | В cloud AI-сеть без loopback/частных адресов, тестовый провайдер недоступен | VERIFIED | `test_cloud_netpolicy_blocks_server_networks`, `test_cloud_ai_profiles_reject_loopback_and_test_provider`, `test_cloud_dns_to_private_address_blocked` |
| RQ-CLOUD-13 | Резервное копирование и восстановление с проверкой целостности | VERIFIED | `test_backup_and_restore_roundtrip`, `test_restore_rejects_damaged_archives`, `test_backup_with_key_and_cli` |
| RQ-CLOUD-14 | Решение по PostgreSQL (ADR-016) | IMPLEMENTED_NOT_VERIFIED (решение, без нагрузочного теста) | ADR-016 |
| RQ-CLOUD-15 | UI входа, регистрации, восстановления, аккаунта; индикатор пользователя во всех оболочках; ru/en | VERIFIED | `account.test.tsx` (16), e2e `cloud-accounts` |
| RQ-CLOUD-16 | Ключевые API-тесты в режиме cloud | VERIFIED | `tests/cloud/` (94) |
| RQ-CLOUD-17 | Развёртывание облачного режима за HTTPS-прокси | BLOCKED (нет домена, VPS, TLS — OPE-005_BASELINE §5) | — |

## 7. Возможные конфликты при слиянии

`backend/blockcode/storage/projects.py` (вставка проекта, список, квота размера), `storage/archive.py` не
менялся (импорт идёт через `insert_project`), `api/app.py` (middleware, зависимость роутеров),
`config.py`, `frontend/src/App.tsx` (дерево маршрутов), `api/http.ts`, `api/sse.ts`, `shell/TopBar.tsx`,
`tablet/TabletShell.tsx`, `mobile/screens/Projects.tsx`, `scripts/test.sh`, `packaging/build.py`,
`.env.example`, `docs/API/CONTRACT.md`, `SECURITY.md`. Новый маршрут с параметром пути у другого
исполнителя должен попасть в таблицу `accounts/access.py`, иначе упадёт `test_every_route_param_is_covered`.
Если базовый путь IDE станет `/app/`, `hardNavigate` уже учитывает `import.meta.env.BASE_URL`.

## 8. Идеи для 2.1

- Слой репозиториев и PostgreSQL по пути ADR-016; квоты и активные запуски в общем хранилище.
- Подтверждение email и двухфакторная аутентификация (TOTP) при настроенной почте.
- Изоляция исполнения уровня контейнера для недоверенных пользователей облака.
- Пространства имён проектов по пользователю (slug уникален в пределах пользователя).
- Административный веб-интерфейс (пользователи, квоты, блокировка аккаунта).
