# STATUS — BlockCode AI 2.0

**Контрольная точка: 2026-12-21, финальная итерация (этапы A–H). Версия `2.0.0-rc.2` (release candidate).
Ожидается приёмка владельцем.**
Версия: `backend/blockcode/__init__.py` — `2.0.0-rc.2`, `backend/pyproject.toml` — `2.0.0rc2`, `frontend/package.json`.
Ветка: `development/blockcode-2.0` (в `origin`). `main` = `a6f5c3a` (только README), в `main` ничего не вливалось.

## Где мы

| Этап | Состояние |
|---|---|
| INIT … REL (rc.1) | выполнены 2026-12-10, `7a9bea4` … `a6d1f93` |
| OPE-005 | выполнен, все ветки влиты (`9d3f71b` … `4586b5b`), отчёты `docs/OPE/OPE-005_*.md` |
| FINAL A–D | исходное состояние ([docs/FINAL/CONTINUATION_BASELINE.md](docs/FINAL/CONTINUATION_BASELINE.md)), исправления CI и U1, исследование UPG-Sync, демонстрационная цепочка |
| FINAL E–G | документация DOCX/PDF, презентация, материалы защиты — в комплекте `BlockCode_AI_2_0_FINAL` (вне Git); анализ образца и согласованность — `docs/FINAL/` |
| FINAL H | комплект, манифест и SHA256SUMS — [docs/FINAL/FINAL_ENGINEERING_REPORT.md](docs/FINAL/FINAL_ENGINEERING_REPORT.md) |

## Проверено (2026-12-21)

- Локально (Linux, Python 3.13): ruff — ок; mypy strict — 81 файл (linux и win32); **pytest — 1050 passed,
  3 skipped**; tsc — ок; **vitest — 44 файла, 513 тестов**; ESLint — 0 ошибок; check:tokens — ок; vite build — ок;
  сайт — 74 страницы, 16 тестов, ссылки — ок.
- E2E: 15 сценариев `scripts/test.sh e2e` — результат в [docs/FINAL/FINAL_QA_REPORT.md](docs/FINAL/FINAL_QA_REPORT.md).
- CI GitHub Actions, прогон `50875814948` (`789514c`): все задания зелёные, включая «Пакет windows» (exe,
  установщик, тихая установка в каталог с пробелами и кириллицей, повторная установка, удаление) и «Пакет linux».
- RCM ([REQUIREMENTS_MATRIX.csv](REQUIREMENTS_MATRIX.csv), 425 строк): VERIFIED 384, PARTIAL 24,
  IMPLEMENTED_NOT_VERIFIED 11, BLOCKED 5, NOT_IMPLEMENTED 1. BC-TC-001…110: 104 VERIFIED, 6 PARTIAL.

## Почему не 2.0.0

Не выполнены внешние проверки: реальная AI-генерация (ключ Mistral отвечает 402, других ключей нет), ручная
установка на реальной Windows 10/11, реальные мобильные устройства, публикация сайта и облака (нужны домен,
сервер, TLS). Стабильную версию утверждает владелец. Полный список — [docs/FINAL/KNOWN_LIMITATIONS.md](docs/FINAL/KNOWN_LIMITATIONS.md).

## Блокирующие проблемы

Блокирующих дефектов кода нет. Внешние блокеры: оплаченный AI-ключ или локальный Ollama; доступ к Windows;
домен и сервер для публикации; решения владельца о лицензии, стабильном выпуске и слиянии в `main`.

## Следующий конкретный шаг

Приёмка владельцем: установить `BlockCode-AI-2.0.0-rc.2-windows-x64-setup.exe` из комплекта на Windows 10/11 и
пройти демонстрационную цепочку (`DEMONSTRATION/demonstration_script.pdf`); заполнить в документации и
выступлении места «[заполняется авторами]» (вклад участников, образовательная организация). Далее —
[HANDOFF.md](HANDOFF.md) §4.
