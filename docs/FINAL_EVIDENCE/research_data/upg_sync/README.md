# Сырые данные исследования UPG-Sync (копия для пакета доказательств)

Происхождение: копия файлов `backend/research/results/upg_sync_*` и манифеста
`backend/research/datasets/upg_sync/manifest.json` ветки `final/research`. Файлы не редактировались вручную.
Их записывает `python -m research.exp_upg_sync` (запуск из `backend/`, окружение `.venv`); прогон выполнен на
коммите `fa840df` (поле `meta.environment.git_head` в `upg_sync_summary.json`), 92 программы, 3 цикла,
seed 20261221, время прогона 116,3 с.

Протокол — `docs/RESEARCH/UPG_SYNC_PROTOCOL.md`, отчёт — `docs/RESEARCH/UPG_SYNC_REPORT.md`.

| Файл | Содержимое |
|---|---|
| `upg_sync_summary.json` | агрегаты по группам (all, L1–L3, полностью в блоках, с сырым Python) и циклам 0–3 с интервалами Уилсона и бутстрэпа; дрейф; статистика правок; контроль без правок; время; границы подмножества; среда |
| `upg_sync_raw.json` | все строки «программа × цикл» (включая разницы текстов и stdout при расхождениях), все правки, контроль |
| `upg_sync_cycles.csv` | строки «программа × цикл» (без длинных полей) |
| `upg_sync_edits.csv` | 552 правки: сторона, вид, цель, исход |
| `upg_sync_control.csv` | контроль: 3 цикла преобразования без правок |
| `upg_sync_timings.csv` | время каждого вызова `python_to_blocks` / `blocks_to_python` (мс) |
| `manifest.json` | датасет: 109 кандидатов, 92 включены, уровни, метрики, SHA-256 файлов программ |

Время зависит от машины (общая облачная ВМ): сопоставимо только внутри одного прогона.

Контрольные суммы SHA-256:

```
21dd7d44e6604e5a8f535bf251aa43c912cbc271091735ace3b47542d7825034  manifest.json
b8421c867de542533a89862a65ef3704f57c50defeb8122b2b64a6c0a229606e  upg_sync_raw.json
31c26362e14e478d35c162f1dab465010703a09e21774559d77197bc22a053ea  upg_sync_summary.json
09cd699fc73e03e56c75667e014fb3ec67ceec765e89f5958cd500bdf8ef6b9f  upg_sync_control.csv
7deceefb1ea8902aed744fef639803208ae064ca9daa8c4709907e48c4184f8c  upg_sync_cycles.csv
13b752b76e446bbe71e8fb34dbf511d51d0a7b3a8ae3cf89b2115a488e1a6be8  upg_sync_edits.csv
717482f6cd032cf868a2b0019e4f107d0ce6202e014a61db782bd0fe24587506  upg_sync_timings.csv
```
