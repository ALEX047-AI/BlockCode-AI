# ADR-007. Контракт API в snake_case без маппинга

- **Статус:** Принято (OPE-001)
- **Дата:** 2026-12-10

## Контекст

Дизайн-спецификации (`AI_CONNECTION_SPEC.md §12`, `DEMO_DATA.json`) записаны в camelCase TypeScript (`keyRef`,
`baseUrl`). Backend на Pydantic естественно пишет snake_case. Слой преобразования имён в обе стороны —
источник ошибок.

## Решение

JSON на проводе — **snake_case везде** ([docs/API/CONTRACT.md](../API/CONTRACT.md) §0). Frontend-типы
(`frontend/src/api/types.ts`) повторяют проводной формат без маппинга. Модели AI_CONNECTION_SPEC перенесены в
snake_case (`key_ref`, `base_url`, `fallback_policy`).

## Альтернативы

- camelCase на проводе (alias_generator в Pydantic): расходится с Python-кодом и OpenAPI.
- Автоматический маппинг в HTTP-клиенте frontend: невидимые преобразования, проблемы с ключами-путями в словарях (`files: {path: …}`).

## Последствия

- Один словарь имён для backend, frontend, OpenAPI и документации.
- Имена в коде frontend отличаются от имён в дизайн-спецификациях; при сверке с дизайном это нужно учитывать.
