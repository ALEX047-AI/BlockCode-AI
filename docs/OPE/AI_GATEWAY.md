# AI Gateway — эксплуатация и устройство

Пакет `backend/blockcode/ai`, маршруты `backend/blockcode/api/routes_ai.py`. Контракт — `docs/API/CONTRACT.md` §4, §8;
требования UI — `docs/DESIGN/handoff/AI_CONNECTION_SPEC.md`.

## Модули
| Модуль | Назначение |
|---|---|
| `ai/models.py` | pydantic-модели (snake_case): `AiProfile`, `ModelInfo`, `FeatureAssignment`, `ProjectAiPolicy`, `ConnectionLogEntry`, `ChatRequest`…; `compute_kind()` |
| `ai/netpolicy.py` | защита от SSRF: схема, DNS, проверка IP, фиксированные пути |
| `ai/secrets.py` | хранилище ключей (`session`, `server_secret`, `browser_encrypted`), `redact()` |
| `ai/providers/` | адаптеры: `openrouter`, `mistral`, `openai`, `openai_compatible`, `ollama`, `custom`, `test` |
| `ai/profiles.py` | SQLite: профили (без ключей), состояние, назначения, кэш моделей 24 ч, журнал, политика проекта |
| `ai/gateway.py` | `generate()`, `ai_available()`, разрешение профиля, проверка, оценка стоимости, отмена |
| `ai/context.py` | сборка контекста, `never_send`, детектор секретов, оценка токенов, предпросмотр |
| `ai/chat.py` | сценарий чата: согласие, резерв, SSE-события, разбор предложений изменений |

## Переменные окружения
| Переменная | По умолчанию | Смысл |
|---|---|---|
| `BLOCKCODE_ALLOW_LOOPBACK_AI` | `1` | разрешить loopback для подключений типа `local` (Ollama на той же машине) |
| `BLOCKCODE_ALLOW_PRIVATE_AI` | `0` | разрешить адреса частных сетей (10/8, 172.16/12, 192.168/16, 100.64/10, fc00::/7) |
| `BLOCKCODE_ENABLE_TEST_PROVIDER` | `0` | тестовый провайдер `test` (эхо); в `/ai/providers` помечен `is_test: true` |

## Тип подключения
`local` — если хост `localhost`/`127.0.0.1`/`::1` (для любого провайдера); иначе OpenRouter/Mistral/OpenAI →
`external`, OpenAI-compatible/Custom/Ollama на удалённом хосте → `custom_server`.

## Сетевая политика (SSRF)
- только `http`/`https`; логин/пароль, query и fragment в Base URL запрещены;
- перед каждым запросом хост разрешается через DNS и проверяется каждый IP (в т.ч. IPv4-mapped IPv6);
- всегда запрещены: `169.254.0.0/16`, `fe80::/10`, `fd00:ec2::254`, `0.0.0.0/8`, `::`, multicast, `240.0.0.0/4`;
- loopback — только для `kind=local` и при `ALLOW_LOOPBACK_AI`; частные сети — только при `ALLOW_PRIVATE_AI`;
- `follow_redirects=False`: ответ 3xx — ошибка `provider_error`;
- запросы только к фиксированным путям адаптера (`/models`, `/chat/completions`, `/key`, `/api/tags`, `/api/version`,
  `/api/chat`) — gateway нельзя использовать как общий прокси;
- `http://` для `custom_server` → предупреждение в `profile.warnings`.
- Известное ограничение: между проверкой DNS и соединением возможна подмена записи (DNS rebinding); риск снижен
  запретом redirect и фиксированными путями.

## Ключи
- `session` (по умолчанию): только память процесса backend, теряются при перезапуске → профиль `unconfigured`.
- `server_secret`: `$BLOCKCODE_DATA_DIR/ai_secrets.enc` (Fernet), ключ шифрования — `ai_secrets.key` (0600).
  На Windows права 0600 не гарантируются — выдаётся предупреждение.
- `browser_encrypted`: ключ хранится в браузере (WebCrypto); backend получает его через `PUT /ai/profiles/{id}/key`
  и держит только в памяти сессии.
- В БД — только `key_ref` (случайный, не содержит ключа). Экспорт профилей — без ключей и `key_ref`.
  Удаление профиля удаляет секрет. Ошибки и журнал проходят `redact()`; SSE-ответы дополнительно очищаются от
  значений сохранённых ключей.

## Адаптеры
Единый интерфейс: `list_models`, `validate_connection` (этапы `reachability → auth → model → generation`, по 10 с),
`generate`, `stream_generate`, отмена через отмену asyncio-задачи, `normalize_error → ConnStatus`, `get_capabilities`.

| Ошибка | ConnStatus |
|---|---|
| 401/403 | `invalid_key` |
| 404 (или 400 «invalid model») при генерации/проверке модели | `model_unavailable` |
| 429 | `rate_limited` (учитывается `Retry-After`, > 30 с — без повтора) |
| `ConnectError` | `unreachable` |
| прочие транспортные ошибки | `network_error` |
| `Timeout`, 408 | `timeout` |
| 5xx, 3xx, прочее | `provider_error` |

Повторы с экспоненциальной задержкой (0.5, 1, 2 с…) — только для `network_error`, `timeout`, `rate_limited`;
число — `params.retries`. OpenRouter: цены за токен × 1e6 → `$ / 1M`, `supported_parameters` → `tools`/`json`/
`reasoning`, ключ проверяется `GET /key`, заголовки `HTTP-Referer: https://blockcode.local`, `X-Title: BlockCode AI`.
Mistral/OpenAI — без цен (`state=partial`). Ollama — `/api/version`, `/api/tags` (`installed=true`), `/api/chat`
(NDJSON), ключ не нужен. Custom — формат `openai_chat`, свой заголовок авторизации (`Authorization` → `Bearer`,
другое имя → ключ как есть) и доп. заголовки (запрещены `Host`, `Authorization`, CR/LF…).

## Разрешение профиля для функции
явный `profile_id` → `FeatureAssignment` → `ProjectAiPolicy.profile_id` → активный профиль.
Параметры профиля наследуются, `params_override` назначения их переопределяет. При сохранении назначений
параметры проверяются по модели из кэша (`max_tokens ≤ context_length`, `context_limit ≤ context_length`,
`max_tokens < context_limit`); при генерации `max_tokens` ограничивается контекстом модели.

## Чат проекта (`POST /projects/{pid}/ai/chat`, SSE)
1. AI выключен → `error {status: disabled}`; нет профиля → `error {status: unconfigured}`.
2. Контекст: выделение, сущность UPG, файлы, диагностика, граф, запуск. `never_send` и файлы с признаками
   секретов исключаются (`excluded`), секреты в сообщениях маскируются. Токены ≈ символы/4 (приблизительно).
   Превышение `context_limit − max_tokens` — элемент исключается.
3. Внешний провайдер без `external_consent_given` → `consent_required` (куда, что, сколько токенов, стоимость).
4. `meta` → `delta`… → `done {text, usage, proposals, require_review: true}`. Предложения — блоки
   ```` ```lang path=… ```` или ```` ```python title="…" ````; пути проверяются (без `..`, не абсолютные).
   Применение — только через changeset (ревью отключить нельзя).
5. Резерв при `rate_limited`/`network_error`/`timeout` (только пока не было дельт):
   `deny` → `error`; `ask` → `fallback_required`; `allow` → локальный/тот же сервис — автоматически (запись
   `fallback` в журнале), другой внешний владелец — `fallback_required {notice: true}` один раз за сессию.
   Повтор запроса с `fallback_consent: <profile_id>` использует резерв.
6. Отмена: `POST /ai/requests/{request_id}/cancel` (id из `meta` или переданный клиентом `request_id`) →
   `error {status: cancelled}`.

## Журнал
`GET /ai/logs`: время, профиль, провайдер, операция (`models`, `test`, `chat`, `generate`, `fallback`, `enable`…),
статус, длительность и безопасное пояснение (`feature=…; model=…`). Промпты, код и ключи не пишутся. Хранится
последняя 1000 записей.

## Для других подсистем
```python
from blockcode.ai.gateway import AiUnavailable, ai_available, generate
if ai_available("agents_llm"):
    res = await generate(messages, feature="agents_llm", project_id=pid)  # GenerationResult
```
`AiUnavailable` (HTTP 503, `details.status`, `details.reason`) — AI выключен, не настроен, нет согласия на
внешнего провайдера (`reason=consent_required`) или ошибка провайдера. Ответ никогда не имитируется.

## Тесты
- `tests/test_ai_adapters.py`, `tests/test_ai_api.py` — офлайн (httpx.MockTransport, подменённый DNS).
- `tests/test_ai_live.py` — только бесплатные `GET /models` OpenRouter и Mistral:
  `BLOCKCODE_LIVE_TESTS=1 pytest tests/test_ai_live.py -m live -s`.
