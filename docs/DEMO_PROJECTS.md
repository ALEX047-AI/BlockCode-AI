# Демо-проекты BlockCode AI 2.0

Демо-проекты создаются в Hub → «Новый проект» → шаблон. Определения — `backend/blockcode/storage/templates.py`
(исходники крупных демо — `backend/blockcode/storage/templates_demo.py`, модели App Builder —
`backend/blockcode/appbuilder/samples.py`). Все проекты ниже, кроме `empty_python`, помечены как демо
(`demo: true` в `GET /api/v2/templates`, чип «Демо» в Hub). Внутри каждого проекта есть `README.md` на русском;
английское название и описание — в метаданных шаблона (`name_en`, `description_en`).

Контрольные данные (ожидаемый stdout) получены фактическим исполнением в песочнице (`core/sandbox.run_isolated`)
и проверяются тестом `backend/tests/test_demo_projects.py`: для каждого демо проект создаётся через API,
анализируется (UPG без диагностик уровня error), `main.py` исполняется, stdout и статус сравниваются с
контрольными. Для блочных демо дополнительно проверяется преобразование Python → Blockly без неподдерживаемых
конструкций.

Модели App Builder и workflow Agent Studio, указанные ниже, загружаются в проект при его создании
(`storage/projects.apply_template_extras`). Workflow с LLM-узлом без подключённого AI получает статус
`blocked` с причиной — ответ модели не имитируется.

| id | Название (ru / en) | Блоки | Образец App Builder (`appbuilder/samples.py`) | Workflow |
|---|---|---|---|---|
| `python_calculator` | Python Calculator (простой) / Python Calculator (simple) | да | — | — |
| `algorithm` | Algorithm Explorer / Algorithm Explorer | да | — | — |
| `multi_file` | Multi-file Python App / Multi-file Python Project | — | — | — |
| `architecture` | Architecture Analysis / Architecture Analysis | — | — | — |
| `ai_agent` | AI Code Assistant / AI Code Assistant | — | — | code_helper.json |
| `agent_workflow` | AI Agent Workflow / AI Agent Workflow | — | — | ticket_reply_ai.json, ticket_triage.json |
| `web_app` | Web Application Builder / Web Application Builder | — | `todo` | — |
| `api_service` | API Service / API Service | — | `validated_api` | — |
| `database_app` | Database Application / Database Application | — | `library_db` | — |
| `calc_engine` | Python Calculator / Python Calculator | — | — | — |

## `python_calculator` — Python Calculator (простой)

**Назначение.** Первое знакомство с BlockCode: четыре функции, словарь операций и обработка деления на ноль. Файл полностью преобразуется в блоки Blockly.

*EN:* Single-file calculator: functions, an operations dictionary and error handling

**Файлы:** `main.py`, `README.md`

**Сценарий демонстрации:**

1. Создайте проект из шаблона и откройте Block Studio — `main.py` показан блоками.
2. Запустите проект: пять примеров, последний — деление на ноль с понятной ошибкой.
3. Измените блок операции и убедитесь, что код в Code Studio обновился.

**Контрольные данные** (`main.py`, статус `ok`):

```text
7 + 5 = 12
10 - 4 = 6
6 * 7 = 42
9 / 3 = 3.0
1 / 0 -> ошибка: Деление на ноль
```

## `algorithm` — Algorithm Explorer

**Назначение.** Пошаговое исследование алгоритмов: пузырёк, вставки, слияние, линейный и бинарный поиск. Удобен для Live Execution (шаги, переменные, стек вызовов).

*EN:* Sorting and searching with step-by-step state recording

**Файлы:** `main.py`, `algorithms/__init__.py`, `algorithms/sorting.py`, `algorithms/search.py`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py` в Live Execution и пройдите шаги `bubble_sort`.
2. Откройте Architecture Map: `main` вызывает функции модулей `sorting` и `search`.
3. Откройте `algorithms/search.py` в Block Studio.

Примечание: Случайные данные фиксированы `random.seed(42)` — вывод воспроизводим.

**Контрольные данные** (`main.py`, статус `ok`):

```text
Исходные данные: [82, 15, 4, 95, 36, 32, 29, 18]
Пузырёк: [4, 15, 18, 29, 32, 36, 82, 95] обменов: 17
  шаг: [15, 82, 4, 95, 36, 32, 29, 18]
  шаг: [15, 4, 82, 95, 36, 32, 29, 18]
  шаг: [15, 4, 82, 36, 95, 32, 29, 18]
Вставками: [4, 15, 18, 29, 32, 36, 82, 95] шагов: 7
Слиянием: [4, 15, 18, 29, 32, 36, 82, 95]
Линейный поиск 36 -> 4
Бинарный поиск 36 -> индекс 5 проб: 2
```

## `multi_file` — Multi-file Python App

**Назначение.** Проект из нескольких модулей: классы `Item` и `Inventory`, загрузка данных, отчёт. Показывает импорты между файлами и вызовы между модулями.

*EN:* Warehouse inventory: several modules, classes and imports

**Файлы:** `main.py`, `inventory/__init__.py`, `inventory/models.py`, `inventory/storage.py`, `inventory/report.py`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: две команды списания выполняются, третья отклоняется.
2. В Architecture Map найдите связи `main → inventory.storage → inventory.models`.
3. Переименуйте метод в Code Studio и посмотрите, как изменился граф.

**Контрольные данные** (`main.py`, статус `ok`):

```text
Списано 20 шт. A-100
Списано 5 шт. C-300
Ошибка: Недостаточно товара B-200
A-100  Карандаш  x100
B-200  Тетрадь  x40
C-300  Ластик  x3
Итого: 4186.0
Мало на складе: ['C-300']
```

## `architecture` — Architecture Analysis

**Назначение.** Пример для анализа архитектуры: четыре слоя (api → services → repositories → domain) с однонаправленными зависимостями. UPG показывает модули, классы и вызовы.

*EN:* Layered online shop (domain, repositories, services, API) for the Architecture Map

**Файлы:** `main.py`, `shop/__init__.py`, `shop/domain/__init__.py`, `shop/domain/models.py`, `shop/repositories.py`, `shop/services/__init__.py`, `shop/services/pricing.py`, `shop/services/orders.py`, `shop/api/__init__.py`, `shop/api/handlers.py`, `README.md`

**Сценарий демонстрации:**

1. Откройте Architecture Map: слои и связи IMPORTS/CALLS между ними.
2. Выберите `OrderService.place_order` и посмотрите входящие и исходящие связи.
3. Запустите `main.py`: два заказа оформлены, два отклонены с ошибкой 422.
4. После запуска на карте появляются динамические связи (execution).

**Контрольные данные** (`main.py`, статус `ok`):

```text
Анна -> {'status': 201, 'order_id': 'ORD-1', 'total': 1008.0, 'lines': 2}
Борис -> {'status': 201, 'order_id': 'ORD-2', 'total': 370.0, 'lines': 1}
Вера -> {'status': 422, 'error': "'Товар не найден: XX-9'"}
Глеб -> {'status': 422, 'error': 'Количество должно быть больше нуля'}
Заказов сохранено: 2
```

## `ai_agent` — AI Code Assistant

**Назначение.** Агент-помощник по коду. Детерминированная часть (поиск длинных строк, TODO, функций без документации) работает без AI. Workflow `Code Helper` в Agent Studio передаёт замечания LLM-узлу для пояснения.

*EN:* Code helper: rules work without AI; the LLM explanation needs a connected AI provider

**Файлы:** `main.py`, `helper/__init__.py`, `helper/rules.py`, `helper/agent.py`, `.blockcode/workflows/code_helper.json`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: три запроса обрабатываются правилами без AI.
2. Откройте Agent Studio → `Code Helper` и запустите его с текстом кода.
3. Без подключения AI узел «Правила» выполняется, а LLM-узел и запуск получают статус blocked с причиной — ответ не имитируется.
4. Подключите AI в AI Connection Manager и повторите запуск.

Примечание: AI-часть требует подключения провайдера и согласия на передачу данных.

**Контрольные данные** (`main.py`, статус `ok`):

```text
Где нет документации? -> {'docstrings': ['def area', 'class Shape']}
Найди TODO -> {'todo': [2]}
Проверь всё -> {'long_lines': [], 'docstrings': ['def area', 'class Shape'], 'todo': [2]}
```

## `agent_workflow` — AI Agent Workflow

**Назначение.** Демонстрация Agent Studio. `Ticket Triage (без AI)`: Trigger → Input → Restricted Code → Router → Prompt → Output, полностью работает без AI. `Ticket Reply (AI)`: LLM-узел и подтверждение человеком; без подключения AI запуск честно получает статус blocked.

*EN:* Ticket triage: a no-AI workflow (sandbox, routing) and a workflow with an LLM node

**Файлы:** `main.py`, `triage/__init__.py`, `triage/rules.py`, `.blockcode/workflows/ticket_triage.json`, `.blockcode/workflows/ticket_reply_ai.json`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: четыре обращения разобраны правилами.
2. Agent Studio → `Ticket Triage (без AI)` → запуск с текстом «Не проходит оплата»: результат — команда «Финансы».
3. Запустите `Ticket Reply (AI)` без AI: статус blocked и причина в журнале.
4. С подключённым AI запуск останавливается на Human Approval до решения оператора.

**Контрольные данные** (`main.py`, статус `ok`):

```text
billing high Финансы | Срочно! Не проходит оплата картой
bug normal Разработка | Приложение падает при открытии отчёта
access normal Поддержка | Забыл пароль от личного кабинета
other normal Поддержка | Подскажите график работы
```

## `web_app` — Web Application Builder

**Назначение.** Веб-приложение «список задач» в двух видах: написанный вручную FastAPI-код (анализируется, логика хранилища исполняется `main.py`) и модель App Builder `todo_app`, из которой генерируется самостоятельное приложение FastAPI + SQLite.

*EN:* Task Board: FastAPI code plus the App Builder model “todo_app” (generate, preview, export)

**Файлы:** `main.py`, `app/__init__.py`, `app/main.py`, `app/models.py`, `app/store.py`, `static/index.html`, `requirements.txt`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: логика хранилища задач без веб-сервера.
2. Откройте App Builder: UI Designer, Backend Designer, API Designer, Database Designer показывают модель `todo_app`.
3. Preview: интерфейс в песочнице iframe, запросы API записываются в журнал.
4. Export: проверки и zip; распакуйте, `pip install -r requirements.txt`, `./run.sh` — задачи создаются, отмечаются (PATCH) и удаляются.

**Контрольные данные** (`main.py`, статус `ok`):

```text
Ошибка: Название задачи не должно быть пустым
1 Сверстать главную done True
Задач: 1
```

## `api_service` — API Service

**Назначение.** API-сервис с проверкой входных данных. Правила проверки — чистый Python (`service/validation.py`), их исполняет `main.py`. Модель App Builder `contacts_api` генерирует сервис регистрации: имя, e-mail (регулярное выражение), возраст (диапазон); неверные данные → 422, повтор e-mail → 409.

*EN:* Notes REST API with data validation plus the App Builder model “contacts_api” (422 errors)

**Файлы:** `main.py`, `service/__init__.py`, `service/main.py`, `service/schemas.py`, `service/validation.py`, `service/repository.py`, `requirements.txt`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: одна заметка создана, четыре запроса отклонены (422).
2. Откройте App Builder → API Designer: маршруты, коды ошибок, модели.
3. Export → запуск → `POST /api/contacts` с неверным e-mail возвращает 422.

**Контрольные данные** (`main.py`, статус `ok`):

```text
201 {'id': 1, 'title': 'Купить хлеб', 'body': '', 'tags': ['дом']}
422 ['title: обязательное поле']
422 ['tags: только буквы и цифры']
422 ['title: длиннее 200 символов']
422 ['tags: ожидается список']
Заметок с тегом дом: 1
```

## `database_app` — Database Application

**Назначение.** Приложение с базой данных. `main.py` показывает ограничения целостности на мини-СУБД в памяти. Модель App Builder `library_db` (Database Designer: authors ← books) генерирует приложение на SQLite: данные сохраняются между перезапусками.

*EN:* Library: authors and books with a foreign key, uniqueness and cascade; App Builder on SQLite

**Файлы:** `main.py`, `library/__init__.py`, `library/db.py`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: повтор автора и книга без автора отклонены, удаление автора удаляет его книги.
2. Откройте App Builder → Database Designer: сущности, PK/FK, диаграмма.
3. Export → запуск → добавьте автора и книгу, перезапустите сервер — данные на месте.

**Контрольные данные** (`main.py`, статус `ok`):

```text
Отклонено: authors.name должно быть уникальным
Отклонено: books.author_id: нет записи в authors
Книг: 2 авторов: 2
После удаления автора Чехов — книг: 1
Каталог: ['Война и мир']
```

## `calc_engine` — Python Calculator

**Назначение.** Основной демо-проект по DEMO_DATA: калькулятор выражений из токенизатора, парсера и вычислителя. Используется во всех студиях и в App Builder (модель `calc_web`).

*EN:* Demo project: expression calculator (tokenizer, parser, evaluator)

**Файлы:** `main.py`, `calculator/__init__.py`, `calculator/tokenizer.py`, `calculator/parser.py`, `calculator/errors.py`, `calculator/evaluator.py`, `calculator/ops.py`, `tests/test_evaluator.py`, `pyproject.toml`, `README.md`

**Сценарий демонстрации:**

1. Запустите `main.py`: три выражения вычислены, на `12 / (3 - 3)` исполнение останавливается с ZeroDivisionError в `calculator/ops.py:9` — это намеренный дефект демо (DEMO_DATA), исправляемый через changeset.
2. Live Execution: остановитесь в `Evaluator.evaluate` и посмотрите переменные.
3. Architecture Map: путь `main → calculate → Parser → Evaluator → apply_op`.
4. App Builder → «Загрузить демо calc_web» → Preview и Export.

**Контрольные данные** (`main.py`, статус `error`):

```text
2 * (3 + 4) = 14.0
2 ^ 10 = 1024.0
(1 + 2) * 3 = 9.0
```

Исполнение намеренно завершается `ZeroDivisionError` в `calculator/ops.py:9` (дефект демо-сценария, исправляется через changeset).
