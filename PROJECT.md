# PROJECT — паспорт проекта BlockCode AI 2.0

| Поле | Значение |
|---|---|
| Название | BlockCode AI 2.0 |
| Тип продукта | интегрированная среда разработки (IDE): программирование блоками и кодом на Python, JavaScript, TypeScript, C, C++, Java, C#, Go, Rust |
| Организация | Sukharev Engineering Lab |
| Автор, ведущий разработчик и куратор | Сухарев Александр Алексеевич |
| Участники проектной команды | Можаровский Антон Евгеньевич, Перчиков Михаил Сергеевич |
| Инженерный стандарт | SEL-ES-2026 (INIT → OPE-001 → OPE-002 → OPE-003 → RCM → OPE-004 → QA → REL → MAINT) |
| Задание | «BlockCode AI 2.0 — Master Engineering Prompt — Final Development», SEL-ES-2026, 09.12.2026 |
| Целевая версия | 2.0.0 |
| Текущая версия | **2.0.0-rc.3** (release candidate; см. [STATUS.md](STATUS.md)) |
| Направления | Software Engineering, Visual Programming, Artificial Intelligence, Program Analysis, Developer Tools, Agent Engineering, Application Engineering, Computer Science Education |
| Язык интерфейса | русский (основной), английский |
| Репозиторий | `github.com/ALEX047-AI/blockcode-ai`, рабочая ветка `development/blockcode-2.0` |
| Лицензия | не выбрана (файла `LICENSE` нет) |

## Назначение

Одна среда, в которой пользователь проходит путь от идеи и алгоритма (блоки) к исходному коду, архитектуре,
исполнению с трассой, диагностике (в том числе с помощью AI) и готовому веб-приложению. Подсистемы связаны
общей моделью — Unified Project Graph. Основные функции работают без AI.

## Состав

Студии: Block Studio, Code Studio, Architecture Map, Live Execution, AI & Agent Studio, App Builder.
Системные компоненты: Project Hub, управление проектами, Onboarding, глобальные и проектные настройки, UPG,
AI Connection Manager, AI Assistant, AI Changeset Review, мобильное и планшетное рабочие пространства.

## Технологии

Frontend: React 18, TypeScript 7, Vite 8, Blockly 13, Monaco Editor 0.58, React Flow (@xyflow/react 13), ELK,
Zustand, TanStack Query, i18next, dockview, Vitest, Playwright.
Backend: Python 3.12+, FastAPI, Pydantic v2, модуль `ast`, SQLite, httpx, cryptography; pytest, Ruff, Mypy.
AI: OpenRouter, Mistral, OpenAI, OpenAI-compatible, Ollama, Custom — через серверный AI Gateway.
Сборка: PyInstaller + Inno Setup (решение владельца, ADR-014), GitHub Actions, Docker (необязательно).

## История

| Версия | Что это |
|---|---|
| 0.1 | прототип на Base44 (в репозиторий не входит; экспорт можно импортировать) |
| 0.2 / 0.3, Backend Increment 03 | упомянуты владельцем, исходники не предоставлены |
| 2.0.0-rc.1 | текущая версия, разработана в рамках задания SEL-ES-2026 (2026-12-10) |

## Ключевые документы

[README.md](README.md) · [SPECIFICATION.md](SPECIFICATION.md) · [ARCHITECTURE.md](ARCHITECTURE.md) ·
[docs/TECHNICAL_DOCUMENTATION.md](docs/TECHNICAL_DOCUMENTATION.md) · [REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv) ·
[ROADMAP.md](ROADMAP.md) · [HANDOFF.md](HANDOFF.md)
