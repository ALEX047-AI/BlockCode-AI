# Block Studio — возможности 60 типов блоков

Файл генерируется скриптом `scripts/blocks_capabilities.py` из словаря блоков
(`backend/blockcode/blocks/vocabulary.py`) и результатов автоматических проверок. Не править вручную.
Сформирован: 2026-12-11 17:16 UTC.

Проверки на каждый тип (эталонный пример — `backend/tests/block_capabilities.py`):

| Столбец | Что проверяется | Где |
|---|---|---|
| Blockly | определение блока зарегистрировано в Blockly 13 | `frontend/src/studios/blocks/capabilities.test.ts` |
| Генерация | блоки → Python без предупреждений; генератор frontend даёт тот же код, что backend (плоский и вложенный пример) | `blocks2py.py`, `python/generator.ts` |
| Обратно | Python → блоки создаёт этот тип, код после повторной генерации совпадает (`ast.dump`); для блоков только Block Studio — код не теряется при импорте сгенерированного кода | `py2blocks.py` |
| Сохранение | BlockState сохраняется и восстанавливается через хранилище проекта (SQLite); Blockly load → save без изменений, повторный цикл стабилен | `projects.put_block_state`, Blockly headless |
| Вложенность | пример внутри функции → цикла (или класса) переживает обратное преобразование | `py2blocks`/`blocks2py` |
| Source Map | у каждого блока-инструкции есть строки в коде; карта строк frontend совпадает с backend; блоки-значения отображаются через инструкцию-владельца | `GenResult.source_map` |

Итого: 360 проверок пройдено, 0 не пройдено (60 типов × 6 столбцов).

| Тип | Категория | Форма | Blockly | Генерация | Обратно | Сохранение | Вложенность | Source Map | Исполняется песочницей | Примечание |
|---|---|---|---|---|---|---|---|---|---|---|
| `variables_get` | Variables | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `variables_set` | Variables | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_name` | Variables | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_assign` | Variables | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_augassign` | Variables | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_annassign` | Variables | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `logic_boolean` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `logic_null` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `logic_negate` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `logic_operation` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `logic_compare` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_compare` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_compare_chain` | Logic | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `math_number` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_literal` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `math_arithmetic` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `math_modulo` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_binop` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `math_single` | Mathematics | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `math_change` | Mathematics | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `text` | Text | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_text_multiline` | Text | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `text_join` | Text | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | только Block Studio: код сохраняется при импорте (другие типы блоков) |
| `bc_fstring` | Text | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_docstring` | Text | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_comment` | Text | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `lists_create_with` | Lists | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_subscript` | Lists | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_slice` | Lists | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_dict` | Collections | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_tuple` | Collections | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `controls_whileUntil` | Loops | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `controls_for` | Loops | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `controls_forEach` | Loops | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_for` | Loops | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `controls_flow_statements` | Loops | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `controls_if` | Conditions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `logic_ternary` | Conditions | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `procedures_defnoreturn` | Functions | top | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `procedures_defreturn` | Functions | top | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `procedures_callnoreturn` | Functions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `procedures_callreturn` | Functions | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_function` | Functions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_return` | Functions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_call` | Functions | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_expr_statement` | Functions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_pass` | Functions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `text_print` | Input/Output | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_input` | Input/Output | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_try_except` | Exceptions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_raise` | Exceptions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_assert` | Exceptions | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_class` | Classes | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_method` | Classes | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_attribute` | Classes | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | через инструкцию-владельца |
| `bc_import` | Modules | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_from_import` | Modules | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_raw_python` | Modules | statement | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | да | строки блока |
| `bc_ai_prompt` | AI | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | нет | только Block Studio: код сохраняется при импорте (другие типы блоков) |
| `bc_api_request` | API | value | ✔ | ✔ | ✔ | ✔ | ✔ | ✔ | нет | только Block Studio: код сохраняется при импорте (другие типы блоков) |

«Исполняется песочницей» — из словаря (`executable`): блоки AI и API генерируют `httpx`, который ограниченный
интерпретатор отклоняет как `unsupported` (docs/OPE/EXECUTION_ENGINE.md §2.4).

Дополнительно (OPE-005): корпус из 204 Python-файлов репозитория (backend, tests, research, packaging) прошёл
Python → блоки → Python без изменения `ast.dump` и без потери комментариев; для 201 файла до 60 000 символов
генератор frontend (после загрузки и сохранения в Blockly) дал тот же код и ту же карту строк, что backend.
