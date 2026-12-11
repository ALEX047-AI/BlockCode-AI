# Сырые результаты исследования (копия для финального пакета доказательств)

Происхождение: копия каталога `docs/RESEARCH/results/` ветки `ope005/perf` на 2026-12-11. Файлы не
редактировались вручную. Их записывает команда `python -m research.run_all` (запуск из `backend/`, окружение
`.venv` рабочей копии).

| Прогон | Коммит | Что записано |
|---|---|---|
| `run_all` (все эксперименты, со сравнением с `c8956f8`) | `d70b968` | эксп. 1, 2, 7, 8, дефекты D1–D5 |
| `run_all --only 3,4,5` | `3b77daf` | эксп. 3, 4, 5 (последнее изменение анализатора) |
| `run_all --only 6` | `3b77daf` + правка методики паузы (`18096f7`) | эксп. 6 |

`environment.json` и `summary.json` перезаписаны последним прогоном. Среда: Intel Xeon @ 2.10GHz, 4 vCPU,
16 087 MiB RAM, Ubuntu 24.04.5 LTS, CPython 3.13.18 (общая облачная ВМ). Методика, интерпретация и
ограничения — `docs/RESEARCH/RESEARCH_REPORT.md`, наборы данных — `docs/RESEARCH/DATASETS.md`. Реальные
вызовы AI-моделей не выполнялись. `exp8_ai_eval_smoke.json` — стенд со встроенным провайдером-эхо, а не
оценка модели.

Контрольные суммы SHA-256:

```
985367fe16d6340ed523c19ceeb5508c46af2221345d1d531eb867fce87100a9  defects.json
967d8d387acbf6da1993a0875876cda16d4d00e298d1dd26aebbec29e929f1d4  environment.json
d7c23041f27550f6b5ce0fbcdcd71e696c1799968a6b25822cbc16640fada21d  exp1_codegen.json
f51e3e5e005ec3a22f871b6143c2a6871206119575919ac599816c59558c152c  exp1_codegen_files.csv
da1427ada8e1f355b5ac2c85ccc9af14c7d843ab9ec01b0147652315c643f438  exp1_execution.csv
4752512c2d1766df3fd5576a6093dd28d05a74d66b4746bcf3ce8c8e8b248a5c  exp2_source_mapping.json
ff464f3f659cc0ec2536cabbb0bb2057f49b085f9f35e52b915dddc046547bb3  exp2_source_mapping_files.csv
e478cbd68f40e568ee0c35a395bd3fe59c4bc82c179a230382724ba969658c21  exp3_graphs.csv
ddde9f7b76c0cf80042be3a881e854db4a6eb3fcccab3135ab2b561704efbb23  exp3_graphs.json
d1c421c45e4c5fe7780b02554a9ac36267485ab6f70cf68756857e01d02eaf63  exp3_graphs_baseline.csv
7332a534d1925156afc209eab5586a08e4df92bdcf1f87b1a6c44cee05e56c86  exp3_graphs_baseline.json
121687a95311cb300e5b06a280fe0b6db730253dc3e88d7471714724cd2d8ab4  exp4_static_limits.csv
75860e966bae91789f6f644512c01d93127cb582b1678b24fcd22ef81c914122  exp4_static_limits.json
5ecdc76685c53dd7740ccf65dbddbbc6ba8a00f50c17eb2d27ad8a53332e1c63  exp5_incremental.csv
e098d332e14ce083601827a9bd21ff8d3814dc3d3a211ee0161333451895b609  exp5_upg_consistency.json
33db0a3773d24d3c30e91b799c73d768362bd8637589b93572f4bfbd694944fa  exp6_reproducibility.csv
359bca7cf2dac912bb2cadfde703393e2aa1c1be5d95ec02ca8488c9541535a6  exp6_reproducibility.json
0fe0414e5bc937032639073818130745e31f3fe4ce60e531eea60ea010118695  exp7_performance.json
20d5acc69cce4996bbdf0402c3b0bc1bab69919c9bdec913f67f0ae249a9dad6  exp7_performance_analyzer_blocks_baseline.json
9b8e1de76bb09a6cec328a2979bc199fed8252b54c107f206a08e5fa803e2aeb  exp8_ai_context.json
48883161fdc9ebaba56e0671c529f21217a853fa32b7ed0ac35180a53621468f  exp8_ai_eval_smoke.json
c157de36aa301804bd73cb56986d188b11f3e2b9f4358149dd2c25381ef397d9  exp8_context_sizes.csv
90c3849ccd74e76d1f3fd2da30a3b3eec85bcad222a03250c49ef84780804245  exp8_secrets_files.csv
97927b9be3c003a6d5c49474fcd6f322976cf60b3fb60dcbfcd3a32ea1332147  summary.json
```
