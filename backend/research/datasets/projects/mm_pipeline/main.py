"""Конвейер обработки данных: модули стадий, вызовы через псевдоним модуля."""

import pipeline.stages as st
from pipeline import runner

RAW = ["  12", "7 ", "x", "-3", "40", "", "15"]

cleaned = st.clean(RAW)
print("очищено:", cleaned)
result = runner.run_pipeline(RAW, [st.clean, st.to_numbers, st.only_positive, st.scale])
print("результат:", result)
print("сводка:", runner.summarize(result))
