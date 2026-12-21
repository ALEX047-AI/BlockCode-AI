# Сырые результаты замеров производительности (копия для финального пакета доказательств)

Происхождение: копия файлов `backend/research/results/perf_*` ветки `ope005/perf` на 2026-12-11. Файлы не
редактировались вручную. Их записывает `python -m research.perf_suite` (запуск из `backend/`). Методика,
таблицы и выводы — `docs/QA/PERFORMANCE.md`.

| Файлы | Коммит | Команда |
|---|---|---|
| `perf_api.json`, `perf_ui.json`, `perf_environment.json`; строки `api`/`ui` в `perf_metrics.csv` | `d70b968` | `perf_suite --parts api,ui --repeats 10` |
| `perf_startup.json`, `perf_inprocess.json`, `perf_admin.json`, `perf_bundle.json`; одноимённые строки CSV | `ada051b` | `perf_suite --repeats 10` |
| `perf_desktop.json`; строки `desktop` | `ada051b` | `perf_suite --parts desktop --repeats 10` |
| `perf_*_before.*` (код «до») | `cc2bb3a` | `perf_suite --parts api,inprocess,ui --repeats 10 --tag before` в отдельной рабочей копии |
| `perf_*_variant_model_cache.*` | `308c4f5` | промежуточный замер первой версии кэша анализа (`PERFORMANCE.md`, раздел 4.2) |

Каждая метрика: 1 прогрев + N измерений (N в поле `n`), медиана и p95, все значения — в `samples`.
Сгенерированные контрольные проекты сюда не входят: их детерминированно воспроизводит
`backend/research/perf_projects.py` (seed 20261211).

Контрольные суммы SHA-256:

```
d1d69b7cb43e252708ccd4b24f72a3ebf7036116fd00e34a7615517c93a61b43  perf_admin.json
a14b4e328273342b411489522fa93326c8e6e1a00a3d001c17030a8bfdc9a573  perf_api.json
c92220b20f64ed4b8341236ba657bb08031ab3bfb14e4d02ebc0f2281602a5f8  perf_api_before.json
b94db367abc3b24ee1b8cb8da86e1a1ab4c425e0cd35800d31d3f3e993303098  perf_api_variant_model_cache.json
ad1a41c50ef035449daedfd129bc9d79f5a4b648b9d3e965ae7cdacabbe17d9a  perf_bundle.json
0020a7d36850d029fdcc96485b834da8142feb5a1561d8beffc5e9549e6247d1  perf_desktop.json
b2adc052308f1efd7ec8a56c6c4ab3f89d372d7a9306cb3b24e1efc70faf0814  perf_environment.json
f3b739732209804e47b829d9d3e37d6722d6ff6bcee1410657b881d4bd3d0855  perf_environment_before.json
4cbfab75326687e52f6fe304c32df90101421a48dd7583a7eebc9b3e9c26c2dc  perf_inprocess.json
c274e8af6d33ef3da9a9f2ec691fda1efd29b2d13b8103dd2a549193c767000d  perf_inprocess_before.json
85c12d1817cda5ae39b15f6ab125ad9705ab64386f03ac5f68ee8b261d7c52c6  perf_metrics.csv
d5b92dd6a3ef6eb844206d4a7a6f3a0ea4924c3058eae677273700d6d9e28648  perf_metrics_before.csv
785990542aa84f8f5cf7b18254d80e3ede622da06461a938aa59c4942650790c  perf_metrics_variant_model_cache.csv
47d266660862f51e4c17b73330e84617951ae082da59ca9e2fc604197380bc35  perf_startup.json
d90cc93919ea490e008ec7bb8d266b2f7d35ed132efcbcd6a492e2317ace7a84  perf_ui.json
d10c2bb5a6cb3d3823154f224e5489b0b2ea57a376b57a0ec284660989148d7c  perf_ui_before.json
4581319c3036b093bc5946af20e68a030aba87a09c037115afcd09b4d8933a95  perf_ui_variant_model_cache.json
```
