# Журнал архитектурных решений (ADR) — BlockCode AI 2.0

ADR-001…ADR-006 утверждены заданием SEL-ES-2026 (раздел 10). ADR-007…ADR-016 — решения, которые были фактически
приняты при разработке и подтверждены кодом. Формат каждой записи: контекст, решение, альтернативы, последствия.

| № | Решение | Статус |
|---|---|---|
| [ADR-001](ADR-001-web-application.md) | Основной продукт — веб-приложение | Принято (задание, раздел 10) |
| [ADR-002](ADR-002-sqlite-metadata.md) | SQLite для метаданных, UPG и версионируемых снимков | Принято (задание, раздел 10) |
| [ADR-003](ADR-003-python-to-blockly-subset.md) | Обратное преобразование Python → Blockly для документированного подмножества | Принято (задание, раздел 10) |
| [ADR-004](ADR-004-server-ai-gateway.md) | AI-интеграции через серверный AI Gateway | Принято (задание, раздел 10) |
| [ADR-005](ADR-005-no-realtime-collaboration.md) | Без одновременного многопользовательского редактирования в 2.0 | Принято (задание, раздел 10) |
| [ADR-006](ADR-006-telemetry-off.md) | Телеметрия отключена по умолчанию | Принято (задание, раздел 10) |
| [ADR-007](ADR-007-snake-case-contract.md) | Контракт API в snake_case без маппинга | Принято (OPE-001) |
| [ADR-008](ADR-008-single-sqlite-register-schema.md) | Единая БД SQLite с регистрацией схем подсистем (`register_schema`) | Принято (OPE-001) |
| [ADR-009](ADR-009-backend-rewrite.md) | Backend написан заново, совместимые маршруты Increment 03 сохранены | Принято (INIT) |
| [ADR-010](ADR-010-key-storage-and-ai-routing.md) | Хранение ключей и маршрут AI-запросов: на стороне backend | Принято (OPE-002) |
| [ADR-011](ADR-011-dockview.md) | dockview — единственный механизм док-панелей | Принято (OPE-001) |
| [ADR-012](ADR-012-css-variables-no-tailwind.md) | CSS-переменные из tokens.json без Tailwind | Принято (OPE-001) |
| [ADR-013](ADR-013-ast-interpreter-sandbox.md) | Песочница — AST-интерпретатор в отдельном процессе вместо sys.settrace над CPython | Принято (OPE-001) |
| [ADR-014](ADR-014-exe-build-all-projects.md) | Сборка exe во всех проектах (PyInstaller + Inno Setup) | Принято (решение владельца проекта, 10.12.2026) |
| [ADR-015](ADR-015-csrf-origin-guard.md) | Защита от CSRF проверкой Origin | Принято (QA, дефект D-2) |
| [ADR-016](ADR-016-cloud-storage-sqlite-vs-postgresql.md) | Облачный режим 2.0 на SQLite с владельцем данных; PostgreSQL — после 2.0 через слой репозиториев | Принято (OPE-005) |
| [ADR-017](ADR-017-execution-in-backend-container.md) | Исполнение кода в облаке: песочница в ограниченном контейнере backend, без отдельного worker в 2.0 | Принято (OPE-005) |
| [ADR-018](ADR-018-universal-blocks-tree-sitter.md) | Универсальные блоки: модель без привязки к языку, разбор через tree-sitter, перегонка код ⇄ блоки без потерь | Принято (переработка интерфейса) |

Новое решение оформляется следующим номером в том же формате и добавляется в эту таблицу (CONTRIBUTING.md).
