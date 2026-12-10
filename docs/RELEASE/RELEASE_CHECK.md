# Проверка релизных материалов BlockCode AI 2.0.0-rc.1 (раздел 46)

Дата: 2026-12-10. Ветка `development/blockcode-2.0`. Пакеты собраны в CI, архивы — в облачной среде разработки
(Linux, Python 3.13). Архивы в Git не входят. Их контрольные суммы лежат в `SHA256SUMS.txt` рядом с архивами.

## 1. Сборка exe и пакетов в CI (ADR-014, RQ-044-08)

GitHub Actions, прогон `48607696693` на коммите `dd291c6`: Frontend, Backend (ubuntu-latest),
Backend (windows-latest), «Пакет linux» и «Пакет windows» — все успешны.

| Артефакт | SHA-256 | Проверка |
|---|---|---|
| `BlockCode-AI-2.0.0-rc.1-windows-x64.zip` | `32b5670bec6a87550d6b14bfa1e3453fde02db7d8e916a9342a4d940a16c9df0` | `BlockCode-AI.exe --self-test` на windows-latest (Python 3.12.10): `SELF-TEST OK` |
| `BlockCode-AI-2.0.0-rc.1-windows-x64-setup.exe` | `2aab9dccc91646d25b373c908fb515ad4cb2d0a0588a54c76e3b419b37a7e0d2` | Inno Setup: `Successful compile`. **Установка не запускалась** |
| `BlockCode-AI-2.0.0-rc.1-linux-x64.zip` | `83d3233c8600c1ceedf7e492e4ac64e45e7ecbb75bc646a1f399243a8c0b1b6d` | `--self-test` в CI: `SELF-TEST OK` |

После скачивания артефактов `sha256sum -c SHA256SUMS-windows.txt` и `SHA256SUMS-linux.txt` — OK.
Отдельно локальная Linux-сборка того же кода прошла `--self-test`, а ранее собранный бинарник выполнил
`/api/execute` (факториал, 35 событий трассы).

Не проверено: установка `setup.exe` и запуск приложения на реальной Windows-машине, Live Execution на Windows
(песочница без `rlimit`), скрипты `scripts/*.ps1`.

## 2. Архивы раздела 46

| Архив | Состав | Как собран |
|---|---|---|
| `BlockCode_AI_2_0_FULL.zip` | все отслеживаемые Git файлы ветки на HEAD | `git archive HEAD` |
| `BlockCode_AI_2_0_PATCH.zip` | `blockcode-2.0-vs-main-a6f5c3a.patch` (`git diff --binary`), `commits/*.patch` (`git format-patch`), `CHANGED_FILES.txt`, `APPLY.txt` | относительно `main` = `a6f5c3a` |
| `BlockCode_AI_2_0_Release.zip` | `frontend/dist` (production), `backend/blockcode` и `pyproject.toml` без тестов и исследований, `scripts/`, `docs/`, `packaging/`, README, CHANGELOG, SECURITY, STATUS, HANDOFF, RCM, `.env.example`, Docker; `binaries/` — три артефакта CI и их `SHA256SUMS-*.txt` | сборка из HEAD + артефакты прогона `48607696693` |

Проверки каждого архива:

1. `unzip -t` — ошибок нет.
2. `sha256sum` записан в `SHA256SUMS.txt`, затем `sha256sum -c SHA256SUMS.txt` — OK.
3. Состав (`unzip -l`) просмотрен на запрещённые пути: `node_modules`, `.venv`, `__pycache__`, `.pytest_cache`,
   `.mypy_cache`, `.env` (кроме `.env.example`), `*.key`, `ai_secrets*`, `secrets/`, каталоги данных — не найдены.
4. В FULL нет `dist/`, `build/`, скриншотов QA и исследовательских фикстур с поддельными секретами
   (они создаются во время тестов и игнорируются Git).

## 3. Что не входит

- Ключи AI-провайдеров и пользовательские данные — не создавались и не упаковывались.
- `LICENSE` — лицензия владельцем не выбрана.
- Подпись кода для `.exe` — не настроена (нет сертификата).
