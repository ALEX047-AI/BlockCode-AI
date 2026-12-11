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
70106a0bff1ab2dfc86869e9113aed0591a8c96307c0967988b564046134aa2b  exp1_codegen_files.csv
f27bf7ec313dd58bd2d4e0bba846fe69344b7ce13a57923a92c88d405b08b331  exp1_execution.csv
4752512c2d1766df3fd5576a6093dd28d05a74d66b4746bcf3ce8c8e8b248a5c  exp2_source_mapping.json
5f04d4bc58093ea51ca191b6dd5e7e929abd85e9529e479aae6edc3c383017ff  exp2_source_mapping_files.csv
4f2f1ee44b21cd5cd25a272db5f2e63683df4ccf60f7b739ede2be7dc2b840ac  exp3_graphs.csv
ddde9f7b76c0cf80042be3a881e854db4a6eb3fcccab3135ab2b561704efbb23  exp3_graphs.json
f3b0b933d6842b7ffbe11c90a763bcfb18988b499d8dfb5206f390d11ce6ecec  exp3_graphs_baseline.csv
7332a534d1925156afc209eab5586a08e4df92bdcf1f87b1a6c44cee05e56c86  exp3_graphs_baseline.json
2ef1f19c5941f12a8195e21e9c7e786ec5e3e718d380d9c71878185c85a0a833  exp4_static_limits.csv
75860e966bae91789f6f644512c01d93127cb582b1678b24fcd22ef81c914122  exp4_static_limits.json
b68323e4f1e5ac7a797eeeba8770a3484df946279b739e4af40e61f7a2d5778e  exp5_incremental.csv
e098d332e14ce083601827a9bd21ff8d3814dc3d3a211ee0161333451895b609  exp5_upg_consistency.json
adf39159f6d8bd1f00fafcc46c26fe8a0b35d4955cccfd44298284305784bea7  exp6_reproducibility.csv
359bca7cf2dac912bb2cadfde703393e2aa1c1be5d95ec02ca8488c9541535a6  exp6_reproducibility.json
0fe0414e5bc937032639073818130745e31f3fe4ce60e531eea60ea010118695  exp7_performance.json
20d5acc69cce4996bbdf0402c3b0bc1bab69919c9bdec913f67f0ae249a9dad6  exp7_performance_analyzer_blocks_baseline.json
9b8e1de76bb09a6cec328a2979bc199fed8252b54c107f206a08e5fa803e2aeb  exp8_ai_context.json
48883161fdc9ebaba56e0671c529f21217a853fa32b7ed0ac35180a53621468f  exp8_ai_eval_smoke.json
21a9cf3aa9cc1efbdaa189c5f025e1b8c60de2b1a206e7f650dccca2c3406cf7  exp8_context_sizes.csv
65362fdd488cd736bd80e99d5bee5f275ad88dffe00a4c11ccad558dfd968fdb  exp8_secrets_files.csv
97927b9be3c003a6d5c49474fcd6f322976cf60b3fb60dcbfcd3a32ea1332147  summary.json
```
