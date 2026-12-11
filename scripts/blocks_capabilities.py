"""Таблица возможностей Block Studio: docs/OPE/BLOCKLY_CAPABILITIES.md из словаря блоков и результатов проверок.

    .venv/bin/python scripts/blocks_capabilities.py            # фикстура + проверки backend и frontend + таблица
    .venv/bin/python scripts/blocks_capabilities.py --fixture  # только обновить фикстуру для frontend-теста

Проверки backend — backend/tests/block_capabilities.py (те же, что в test_block_capabilities.py);
проверки frontend — frontend/src/studios/blocks/capabilities.test.ts (vitest, результаты через BC_CAPS_REPORT).
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "tests"))

import block_capabilities as caps

OUT = ROOT / "docs" / "OPE" / "BLOCKLY_CAPABILITIES.md"
MARK = {True: "✔", False: "✘", None: "—"}


def frontend_results() -> dict[str, dict[str, bool]]:
    with tempfile.TemporaryDirectory() as tmp:
        report = Path(tmp) / "caps.json"
        env = {**os.environ, "BC_CAPS_REPORT": str(report)}
        npx = "npx.cmd" if os.name == "nt" else "npx"
        proc = subprocess.run([npx, "vitest", "run", "src/studios/blocks/capabilities.test.ts"],
                              cwd=ROOT / "frontend", env=env, capture_output=True, text=True, check=False)
        if not report.exists():
            sys.stderr.write(proc.stdout[-3000:] + proc.stderr[-3000:])
            raise SystemExit("vitest не записал результаты")
        return json.loads(report.read_text(encoding="utf-8"))


def storage_results() -> dict[str, bool]:
    """Сохранение/восстановление BlockState через хранилище проекта (временный каталог данных)."""
    from blockcode.config import Settings, set_settings
    from blockcode.storage import projects as store
    from blockcode.storage.db import reset_connections

    out: dict[str, bool] = {}
    with tempfile.TemporaryDirectory() as tmp:
        reset_connections()
        set_settings(Settings(data_dir=Path(tmp)))
        pid = store.create_project("capabilities", "empty_python")["id"]
        for spec in caps.VOCABULARY["blocks"]:
            ok = True
            for nested in (False, True):
                ws, _ = caps.workspace_for(spec["type"], nested)
                cur = store.get_block_state(pid, "main.py")
                store.put_block_state(pid, "main.py", {"workspace": ws, "workspace_version": cur["workspace_version"],
                                                       "last_source": "blocks"})
                ok = ok and store.get_block_state(pid, "main.py")["workspace"] == ws
            out[spec["type"]] = ok
        reset_connections()
    return out


def main() -> None:
    caps.FIXTURE.write_text(caps.fixture_text(), encoding="utf-8")
    if "--fixture" in sys.argv:
        print(f"фикстура обновлена: {caps.FIXTURE.relative_to(ROOT)}")
        return
    fe = frontend_results()
    st = storage_results()
    rows = []
    totals = {"ok": 0, "fail": 0}
    for spec in caps.VOCABULARY["blocks"]:
        t = spec["type"]
        be = caps.check_type(t)
        f = fe.get(t, {})

        def fe_ok(prefix: str, f: dict[str, bool] = f) -> bool | None:
            vals = [v for k, v in f.items() if k.startswith(prefix)]
            return all(vals) if vals else None

        cells = {
            "def": f.get("blockly_definition"),
            "gen": be["generate"][0] and bool(fe_ok("generator_")),
            "rev": be["reverse"][0],
            "save": st.get(t, False) and bool(fe_ok("save_restore_")),
            "nest": be["nesting"][0],
            "smap": be["source_map"][0] and bool(fe_ok("source_map_")),
        }
        for v in cells.values():
            totals["ok" if v else "fail"] += 1
        note = be["reverse"][1] if not spec["from_python"] else be["source_map"][1]
        rows.append(f"| `{t}` | {spec['category']} | {spec['shape']} | " + " | ".join(MARK[v] for v in cells.values())
                    + f" | {'да' if spec['executable'] else 'нет'} | {note} |")
    lines = [
        "# Block Studio — возможности 60 типов блоков",
        "",
        "Файл генерируется скриптом `scripts/blocks_capabilities.py` из словаря блоков",
        "(`backend/blockcode/blocks/vocabulary.py`) и результатов автоматических проверок. Не править вручную.",
        f"Сформирован: {datetime.now(UTC).strftime('%Y-%m-%d %H:%M UTC')}.",
        "",
        "Проверки на каждый тип (эталонный пример — `backend/tests/block_capabilities.py`):",
        "",
        "| Столбец | Что проверяется | Где |",
        "|---|---|---|",
        "| Blockly | определение блока зарегистрировано в Blockly 13 | `frontend/src/studios/blocks/capabilities.test.ts` |",
        ("| Генерация | блоки → Python без предупреждений; генератор frontend даёт тот же код, что backend "
        "(плоский и вложенный пример) | `blocks2py.py`, `python/generator.ts` |"),
        ("| Обратно | Python → блоки создаёт этот тип, код после повторной генерации совпадает (`ast.dump`); для блоков "
        "только Block Studio — код не теряется при импорте сгенерированного кода | `py2blocks.py` |"),
        ("| Сохранение | BlockState сохраняется и восстанавливается через хранилище проекта (SQLite); Blockly "
        "load → save без изменений, повторный цикл стабилен | `projects.put_block_state`, Blockly headless |"),
        "| Вложенность | пример внутри функции → цикла (или класса) переживает обратное преобразование | `py2blocks`/`blocks2py` |",
        ("| Source Map | у каждого блока-инструкции есть строки в коде; карта строк frontend совпадает с backend; блоки-значения "
        "отображаются через инструкцию-владельца | `GenResult.source_map` |"),
        "",
        f"Итого: {totals['ok']} проверок пройдено, {totals['fail']} не пройдено (60 типов × 6 столбцов).",
        "",
        ("| Тип | Категория | Форма | Blockly | Генерация | Обратно | Сохранение | Вложенность | Source Map | Исполняется "
        "песочницей | Примечание |"),
        "|---|---|---|---|---|---|---|---|---|---|---|",
        *rows,
        "",
        "«Исполняется песочницей» — из словаря (`executable`): блоки AI и API генерируют `httpx`, который ограниченный",
        "интерпретатор отклоняет как `unsupported` (docs/OPE/EXECUTION_ENGINE.md §2.4).",
        "",
        "Дополнительно (OPE-005): корпус из 204 Python-файлов репозитория (backend, tests, research, packaging) прошёл",
        "Python → блоки → Python без изменения `ast.dump` и без потери комментариев; для 201 файла до 60 000 символов",
        "генератор frontend (после загрузки и сохранения в Blockly) дал тот же код и ту же карту строк, что backend.",
        "",
    ]
    OUT.write_text("\n".join(lines), encoding="utf-8")
    print(f"{OUT.relative_to(ROOT)}: пройдено {totals['ok']}, не пройдено {totals['fail']}")
    if totals["fail"]:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
