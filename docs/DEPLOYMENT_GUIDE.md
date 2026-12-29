# Руководство по развёртыванию BlockCode AI 2.0

Два способа поставки:

- **Облачный сервер** (`BLOCKCODE_MODE=cloud`, вход обязателен): пакет `deploy/` — Docker Compose с обратным
  прокси Caddy (TLS), backend, резервным копированием по расписанию. Разделы 1–9.
- **Настольная программа** (`BLOCKCODE_MODE=local`, один пользователь, без входа): установщик Windows,
  портативные архивы Windows и Linux. Раздел 10.

Состояние на момент написания: пакет **готов к развёртыванию** и проверен смоуком на локальном Docker
(docs/OPE/OPE-005_DEPLOY_DESKTOP.md). Развёртывание в интернете **не выполнялось** (нет сервера, домена и
разрешения владельца): статус BLOCKED до их появления. Домен `blockcode-ai.example` во всех примерах —
зарезервированный пример (RFC 2606), замените его своим.

## Быстрая установка одной командой

Сервер: Linux x86-64, Docker Engine 24+ с Compose v2, 2 CPU и 4 ГБ памяти, 10 ГБ диска. Для публичного сертификата
доменное имя должно указывать на сервер, порты 80 и 443 открыты.

```bash
git clone <репозиторий> blockcode-ai && cd blockcode-ai     # или распаковать архив исходников
sudo deploy/install-server.sh --domain code.example.ru --acme admin@example.ru \
     --admin-email admin@example.ru                          # пароль администратора спросит терминал
```

Скрипт проверяет Docker, создаёт `deploy/.env` из примера, ключ шифрования секретов AI, собирает образы, запускает
стек и ждёт готовности всех сервисов, создаёт первого пользователя и печатает адреса: сайт `https://<домен>/`,
IDE `https://<домен>/app/`. Варианты сертификата: `--acme EMAIL` (Let's Encrypt), `--certs КАТАЛОГ` (свои
`fullchain.pem` и `privkey.pem`), `--internal` (самоподписанный — для закрытой сети и показа). Другие параметры:
`--registration open`, `--http-port`, `--https-port`, `--bind`, `--no-egress`, `--smoke` (смоук на чистом
стенде), `--help`.

Обновление: `sudo deploy/update-server.sh` — копия данных, `git pull`, пересборка, проверка готовности
(`--ref <метка>` — перейти на метку, `--no-pull` — код обновлён вручную).

Проверка скрипта: в CI (job «Развёртывание (смоук)») установка выполняется именно `deploy/install-server.sh
--certs … --smoke` на чистой машине ubuntu-latest. На реальном сервере в интернете установка не выполнялась.

Ниже — то же по шагам, вручную.

## 1. Состав

| Файл | Назначение |
|---|---|
| `deploy/compose.yaml` | сервисы `proxy` (Caddy), `backend` (FastAPI, cloud), `backup` (копии по расписанию) |
| `deploy/compose.no-egress.yaml` | дополнение: backend без выхода в интернет (AI-провайдеры в интернете недоступны) |
| `deploy/.env.example` | пример конфигурации без секретов → копируется в `deploy/.env` (не коммитится) |
| `deploy/proxy/` | образ прокси: сборка IDE и сайта, `Caddyfile.single`, `Caddyfile.subdomains`, `common.caddy` |
| `deploy/backup/backup-loop.sh` | цикл копирования: `admin backup` → `verify-backup` → ротация |
| `deploy/smoke.sh` | смоук-проверка развёрнутого стека (23 проверки) |
| `deploy/install-server.sh` | установка одной командой: `.env`, ключ, сертификат, сборка, запуск, первый пользователь |
| `deploy/update-server.sh` | обновление: резервная копия, новая версия кода, пересборка, проверка готовности |
| `Dockerfile` | образ backend (цель `backend` — без статики; цель `app` — backend + IDE для `docker-compose.yml`) |

Корневой `docker-compose.yml` — локальный запуск одной командой (порт только на 127.0.0.1, режим local), не для интернета.

Схема:

```
интернет ──80/443──▶ proxy (Caddy, uid 10002)        сеть edge
                      │  /          → сайт (статический, в образе)
                      │  /app/      → IDE (SPA, в образе, VITE_BASE=/app/)
                      │  /api/*     → backend:8765    сеть internal (без выхода наружу)
                      ▼
                    backend (uvicorn --proxy-headers, uid 10001, rootfs только для чтения)
                      │  том data:/data (SQLite, секреты AI в зашифрованном виде)
                      │  секрет /run/secrets/blockcode_secrets_key (ключ шифрования, вне тома)
                      │  сеть egress → AI-провайдеры (отключаемо)
                    backup (без сети) — тома data и backups
```

## 2. Требования

- Linux x86-64 с Docker Engine 24+ и Docker Compose v2.20+ (`docker compose version`).
- Для публичного сертификата ACME: DNS-записи A/AAAA домена на сервер, открытые порты 80 и 443.
- Ресурсы по умолчанию: backend до 2 CPU / 2 ГБ / 256 процессов, прокси 1 CPU / 256 МБ, backup 0,5 CPU / 512 МБ.
- Один экземпляр backend (SQLite, ADR-016). Горизонтальное масштабирование не поддерживается.

## 3. Установка

```bash
git clone <репозиторий> blockcode-ai && cd blockcode-ai
cp deploy/.env.example deploy/.env
$EDITOR deploy/.env                     # адреса, TLS, регистрация, SMTP (раздел 4)

# Ключ шифрования секретов AI (Fernet). Хранится ВНЕ тома данных и вне резервных копий.
mkdir -p deploy/secrets
python3 -c "import base64,os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())" > deploy/secrets/secrets.key
sudo chown 10001:10001 deploy/secrets/secrets.key && sudo chmod 0400 deploy/secrets/secrets.key

# Свои сертификаты (если BLOCKCODE_TLS=/certs/fullchain.pem /certs/privkey.pem)
mkdir -p deploy/certs && cp fullchain.pem privkey.pem deploy/certs/
sudo chown 10002:10002 deploy/certs/*.pem && sudo chmod 0400 deploy/certs/privkey.pem

docker compose -f deploy/compose.yaml --env-file deploy/.env up -d --build --wait
docker compose -f deploy/compose.yaml --env-file deploy/.env ps     # все сервисы healthy

# Первый пользователь (при BLOCKCODE_REGISTRATION=closed)
docker compose -f deploy/compose.yaml --env-file deploy/.env exec backend \
  python -m blockcode.admin create-user --email admin@blockcode-ai.example --name "Администратор"
```

Копию `deploy/secrets/secrets.key` сохраните в менеджере секретов: без неё сохранённые AI-ключи
пользователей не расшифровать (проекты и учётные записи от ключа не зависят).

Если Docker Hub отвечает 429 на загрузку базовых образов: `BASE_REGISTRY=mirror.gcr.io/library` в `deploy/.env`
(образы закреплены по дайджесту, зеркало отдаёт те же).

## 4. Адреса и домены (только конфигурацией)

Ни один домен не зашит в код или образы: адреса задаются в `deploy/.env` и аргументами сборки прокси.

**Один домен** (`BLOCKCODE_LAYOUT=single`, по умолчанию):

| Переменная | Значение |
|---|---|
| `BLOCKCODE_DOMAIN` | `blockcode-ai.example` |
| `BLOCKCODE_PUBLIC_HOSTS` | `blockcode-ai.example` |
| `BLOCKCODE_PUBLIC_URL` | `https://blockcode-ai.example/app` |
| `IDE_BASE` / `IDE_DOCS_URL` | `/app/` / `/docs/` |
| `SITE_PUBLIC_URL` / `SITE_APP_URL` / `SITE_API_URL` | `https://blockcode-ai.example` / `/app/` / `/api/` |

Результат: сайт `https://blockcode-ai.example/`, IDE `/app/`, API `/api/`, файлы загрузок `/downloads/`.

**Поддомены** (`BLOCKCODE_LAYOUT=subdomains`):

| Переменная | Значение |
|---|---|
| `SITE_HOST`, `APP_HOST`, `API_HOST`, `DOCS_HOST` | `www.…`, `app.…`, `api.…`, `docs.…` |
| `BLOCKCODE_PUBLIC_HOSTS` | `app.blockcode-ai.example,api.blockcode-ai.example` |
| `BLOCKCODE_PUBLIC_URL` | `https://app.blockcode-ai.example` |
| `IDE_BASE` / `IDE_DOCS_URL` / `IDE_DOCS_URL_EN` | `/` / `https://www.blockcode-ai.example/docs/` / `…/en/docs/` |
| `SITE_APP_URL` / `SITE_API_URL` | `https://app.blockcode-ai.example/` / `https://api.blockcode-ai.example/api/` |

`DOCS_HOST` перенаправляет (308) на `/docs/` сайта. Изменение `IDE_BASE`/`SITE_*` требует пересборки образа
прокси (`up -d --build proxy`).

**CORS, Host, cookie — в обоих вариантах:**

- IDE обращается к API того же источника (`/api/` на домене IDE), поэтому `BLOCKCODE_CORS_ORIGINS` пуст: CORS не
  нужен и не включается. `API_HOST` предназначен для программных клиентов, не для браузера.
- `BLOCKCODE_ALLOWED_HOSTS` = `BLOCKCODE_PUBLIC_HOSTS` + `127.0.0.1,localhost` (для healthcheck): запросы с чужим
  заголовком `Host` отклоняются.
- Cookie сессии `bc_session` (HttpOnly) и `bc_csrf` — без атрибута `Domain` (только хост IDE), `Secure` всегда
  (`BLOCKCODE_COOKIE_SECURE=1`, требование SECURITY_REPORT SEC-12); изменяющие запросы проверяются по `Origin`
  (ADR-015) и `X-CSRF-Token`.
- Backend запускается с `--proxy-headers --forwarded-allow-ips=*`: адрес клиента (ограничение попыток входа) и
  схема берутся из `X-Forwarded-*`. Доверие `*` допустимо, потому что порт backend не публикуется и в сети
  `internal` только прокси; Caddy не пропускает эти заголовки от клиента.

## 5. TLS

`BLOCKCODE_TLS` в `deploy/.env`:

- `/certs/fullchain.pem /certs/privkey.pem` — свои сертификаты из `CERTS_DIR` (монтируется только для чтения).
  Обновление сертификата: заменить файлы и `docker compose … restart proxy`.
- `<email>` — автоматический сертификат ACME (Let's Encrypt/ZeroSSL): нужны публичный DNS и порты 80/443;
  сертификаты и учётная запись — в томе `proxy-data`.
- `internal` — внутренний центр сертификации Caddy (самоподписанный): закрытая сеть и проверки. Корневой
  сертификат: `docker compose … exec proxy cat /data/caddy/pki/authorities/local/root.crt`.

HTTP (80) перенаправляется на HTTPS кодом 308; HSTS `max-age=31536000` выставляется на всех HTTPS-ответах.
Swagger FastAPI (`/docs`, `/openapi.json`) наружу не публикуется: проксируется только `/api/*`.

## 6. Проверки состояния и смоук

| Проверка | Где | Смысл |
|---|---|---|
| `GET /api/health` | публичная | живость процесса (`200`, пока процесс отвечает) |
| `GET /api/ready` | healthcheck backend (каждые 15 с; при старте — каждые 2 с до 60 с) | каталог данных доступен для записи, база открывается и схемы применены; `503` с причиной — иначе |
| `/proxy-health` (HTTP, внутри контейнера) | healthcheck proxy | Caddy отвечает |
| `backup-loop.sh --check` | healthcheck backup | последняя успешная копия не старше `2 × BACKUP_INTERVAL_SECONDS` |

Прокси стартует только после `healthy` backend (`depends_on: condition: service_healthy`).

Смоук после установки и каждого обновления:

```bash
deploy/smoke.sh                       # SMOKE_CACERT=<корневой сертификат>, если сертификат не из публичного CA
```

Проверяет: HTTP→HTTPS, HSTS/nosniff, сайт, IDE и SPA-маршрут, health/ready (`mode=cloud`), 401 без сессии,
закрытость OpenAPI, регистрацию (`BLOCKCODE_REGISTRATION=open`) или создание пользователя администратором,
вход (cookie HttpOnly + Secure), 403 без CSRF-токена, проект, запуск кода (`stdout=5`), остановку бесконечного
цикла, резервную копию, восстановление (проект после копии исчезает, проект до копии на месте), запуск после
восстановления. **Смоук останавливает backend на время восстановления** и откатывает данные к сделанной им
копии: на рабочем сервере с пользователями запускайте его только на тестовом стенде или сразу после установки.

## 7. Журналы

Все сервисы пишут в stdout/stderr (Caddy — JSON), Docker хранит журналы драйвером `json-file` с ротацией
`LOG_MAX_SIZE` × `LOG_MAX_FILE` (по умолчанию 10 МБ × 5 на контейнер).

```bash
docker compose -f deploy/compose.yaml --env-file deploy/.env logs -f --tail 200 backend
```

Пароли, токены и API-ключи в журнал не пишутся (SECURITY.md). Для централизованного сбора замените `x-logging`
в `deploy/compose.yaml` на нужный драйвер (journald, fluentd и т. п.).

## 8. Резервное копирование и восстановление

**Копии по расписанию.** Сервис `backup` раз в `BACKUP_INTERVAL_SECONDS` (по умолчанию сутки) выполняет
`python -m blockcode.admin backup` (SQLite backup API, консистентно при работающем backend), проверяет архив
`verify-backup` (SHA-256 файлов, `PRAGMA integrity_check`) и оставляет `BACKUP_KEEP` последних архивов
`blockcode-<UTC>.zip` в томе `backups`. Неудачная копия удаляется и в ротации не участвует. Ключ шифрования
секретов в архив не входит.

```bash
C="docker compose -f deploy/compose.yaml --env-file deploy/.env"
$C exec backup sh /opt/blockcode/backup-loop.sh --once            # внеочередная копия
$C exec backup ls -l /backups
# Копия за пределы сервера (обязательно: том backups на том же диске)
$C cp backup:/backups/blockcode-20261211T000000Z.zip ./backup-offsite/
```

**Восстановление** (backend остановлен; прежние файлы сохраняются в `/data/pre-restore-<время>`):

```bash
$C stop backend backup
$C run --rm --no-deps backup python -m blockcode.admin restore --from /backups/<архив>.zip --force
$C up -d --wait backend backup proxy
```

Архив с другого сервера сначала копируется в том: `$C cp ./backup-offsite/<архив>.zip backup:/backups/`
(сервис `backup` должен быть запущен). Ключ `deploy/secrets/secrets.key` должен быть тем же, что при создании
копии, иначе сохранённые AI-ключи придётся ввести заново.

## 9. Обновление, миграции, откат, ротация секретов

**Миграции.** Отдельного шага нет: схемы подсистем применяются идемпотентно при первом обращении к базе
(`register_schema`, ADR-008, версия — в таблице `schema_meta`); `/api/ready` становится `200` только после этого.

**Обновление:**

```bash
$C exec backup sh /opt/blockcode/backup-loop.sh --once   # копия перед обновлением
git fetch && git checkout <новая метка>
# в deploy/.env: BLOCKCODE_IMAGE_TAG=<новая версия> (старые образы остаются для отката)
$C up -d --build --wait
deploy/smoke.sh   # только на тестовом стенде (раздел 6); на рабочем — проверка /api/ready и вход
```

**Откат:** вернуть прежние `BLOCKCODE_IMAGE_TAG` и метку репозитория, `$C up -d --wait`. Если новая версия
изменила схему базы, старая версия может с ней не работать: восстановите копию, сделанную перед обновлением
(раздел 8), затем запустите прежние образы.

**Ротация ключа шифрования секретов AI:**

1. Сохранить текущий ключ. Записать новый в `deploy/secrets/secrets.key` (права как в разделе 3).
2. `$C up -d --force-recreate backend`. Секреты, зашифрованные старым ключом, расшифровать новым нельзя:
   AI Connection Manager покажет профили без ключа — пользователи вводят API-ключи заново. Автоматического
   перешифрования между двумя внешними ключами в 2.0 нет (перешифрование выполняется только при переходе с
   локального `ai_secrets.key` на внешний ключ, SEC-08).

**Ротация пароля SMTP:** изменить `BLOCKCODE_SMTP_PASSWORD` в `deploy/.env`, `$C up -d backend`.
**Сброс пароля пользователя:** `$C exec backend python -m blockcode.admin reset-password --email <email>`
(токен показывается один раз). **Сессии** истекают по `BLOCKCODE_SESSION_IDLE_HOURS` / `…_ABSOLUTE_DAYS`.

**Удаление стека:** `$C down` (тома сохраняются); `$C down -v` удаляет **все данные и копии** — сначала
скопируйте архивы за пределы сервера.

## 10. Настольная программа (Windows, Linux)

Приложение для Android подключается к серверу, развёрнутому по этому руководству: [ANDROID.md](ANDROID.md).


Поставка (CI, job «Пакет»): `BlockCode-AI-<версия>-windows-x64-setup.exe` (Inno Setup),
`BlockCode-AI-<версия>-windows-x64.zip` и `BlockCode-AI-<версия>-linux-x64.zip` (портативные), `SHA256SUMS`.
Только x86-64. **Бинарники не подписаны** (сертификата подписи кода нет): Windows SmartScreen может показать
предупреждение «Неизвестный издатель»; сверяйте SHA-256 с `SHA256SUMS`.

**Установка (Windows).** Установщик ставит программу для текущего пользователя (без прав администратора) в
`%LOCALAPPDATA%\Programs\BlockCode AI`, ярлык — в меню «Пуск». Тихая установка:
`setup.exe /VERYSILENT /SUPPRESSMSGBOXES /DIR="D:\Программы\BlockCode AI"`.
**Портативная версия:** распаковать zip в любой каталог (пробелы и кириллица допустимы), запустить
`BlockCode-AI\BlockCode-AI.exe` (Windows) или `BlockCode-AI/BlockCode-AI` (Linux).

**Linux.** Сборка — PyInstaller на `ubuntu-latest` CI; требуется glibc не старше, чем у сборочной машины
(версия печатается в журнале CI, шаг «Сведения о платформе сборки»; на локальной проверке — glibc 2.39).

```bash
unzip BlockCode-AI-<версия>-linux-x64.zip -d ~/Программы
~/Программы/BlockCode-AI/BlockCode-AI            # откроет браузер на http://127.0.0.1:8765/
```

**Параметры запуска:**

| Параметр | Действие |
|---|---|
| `--port N` | порт на 127.0.0.1 (по умолчанию 8765). Если порт занят другой программой — выбирается свободный и печатается сообщение; если занят уже запущенным BlockCode AI — открывается он |
| `--strict-port` | занятый порт → сообщение и код выхода 2 |
| `--data-dir ПУТЬ` | каталог данных (иначе `BLOCKCODE_DATA_DIR`, иначе `~/.blockcode`, в Windows `%USERPROFILE%\.blockcode`) |
| `--no-browser` | не открывать ни окно, ни браузер (только сервер) |
| `--browser` | Windows: открыть IDE в браузере вместо окна программы |
| `--self-test` | самопроверка и выход: health, ready, IDE, сайт, проект, запуск кода в песочнице, экспорт/импорт архива, удаление созданного. Без `--data-dir`/`BLOCKCODE_DATA_DIR` — во временном каталоге, который удаляется |
| `--persist-check` | с `--self-test`: оставить/найти проект-метку `selftest-persist` (проверка сохранения данных) |

Коды выхода: 0 — успех, 1 — самопроверка не пройдена, 2 — порт занят (`--strict-port`), 3 — каталог данных
недоступен для записи.

**Окно программы (Windows).** Exe собран без консоли: IDE открывается в окне программы на WebView2 (входит в
Windows 10/11). Закрытие окна завершает сервер и дочерние процессы. Если окно открыть не удалось (нет WebView2),
программа открывает браузер; сообщения пишутся в `blockcode.log` в каталоге данных.

**Остановка.** Ctrl+C в окне консоли или SIGTERM: сервер завершает запросы (до 10 с), затем завершаются
дочерние процессы песочницы. В Windows процесс программы помещён в объект задания (Job) с
`KILL_ON_JOB_CLOSE`: при закрытии окна консоли или «Снять задачу» ОС завершает и дочерние процессы.

**Данные, обновление и удаление.** Каталог данных находится вне каталога программы.

- Повторный запуск и **обновление поверх** (установщик той же программы, тот же `AppId`, или замена
  распакованного каталога) данные не затрагивают; схема базы обновляется при старте.
- **Удаление** (Windows: «Приложения и возможности» или `unins000.exe /VERYSILENT`) удаляет файлы программы и
  ярлыки; **каталог данных сохраняется** (правило). Удалить данные полностью — вручную удалить
  `%USERPROFILE%\.blockcode` (или свой `BLOCKCODE_DATA_DIR`) после экспорта нужных проектов.
- Портативная версия: удалить распакованный каталог; данные — как выше.
