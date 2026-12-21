"""Графики исследования UPG-Sync по сырым агрегатам ``results/upg_sync_summary.json``.

Нужен matplotlib (не входит в зависимости продукта; ставится в отдельное окружение)::

    python -m venv /tmp/plot && /tmp/plot/bin/pip install matplotlib
    cd backend && /tmp/plot/bin/python research/upg_sync_figures.py

PNG — в ``docs/RESEARCH/figures/``.
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

RESEARCH = Path(__file__).resolve().parent
REPO = RESEARCH.parent.parent
FIG = REPO / "docs" / "RESEARCH" / "figures"
SERIES = ["#257de0", "#f47230", "#00b894"]  # валидированные слоты 1–3 палитры по умолчанию (светлый фон)
TEXT, MUTED, GRID = "#191919", "#666666", "#e6e6e6"


def _style(ax: plt.Axes) -> None:
    for side in ("top", "right"):
        ax.spines[side].set_visible(False)
    for side in ("left", "bottom"):
        ax.spines[side].set_color(MUTED)
    ax.tick_params(colors=MUTED)
    ax.yaxis.grid(True, color=GRID, linewidth=0.8)
    ax.set_axisbelow(True)


def _share_by_cycle(summary: dict, groups: list[tuple[str, str]], metric: str, title: str, out: str) -> None:
    fig, ax = plt.subplots(figsize=(7.2, 4.2), dpi=150)
    cycles = [0, 1, 2, 3]
    for i, (g, label) in enumerate(groups):
        rows = [summary["by_cycle"][g][str(k)][metric] for k in cycles]
        p = [r["p"] for r in rows]
        lo = [r["p"] - r["lo"] for r in rows]
        hi = [r["hi"] - r["p"] for r in rows]
        x = [c + (i - (len(groups) - 1) / 2) * 0.06 for c in cycles]
        ax.errorbar(x, p, yerr=[lo, hi], color=SERIES[i], linewidth=2, marker="o", markersize=7, capsize=3,
                    label=f"{label} (n = {rows[0]['n']})")
    ax.set_xticks(cycles, ["0\n(сразу после\nконвертации)", "1", "2", "3"])
    ax.set_xlabel("Цикл преобразования", color=TEXT)
    ax.set_ylabel("Доля программ", color=TEXT)
    ax.set_ylim(0.45, 1.02)
    ax.set_title(title, color=TEXT, fontsize=11, loc="left")
    ax.legend(frameon=False, loc="lower left", labelcolor=TEXT)
    _style(ax)
    fig.text(0.01, 0.01, "Точки — доля, отрезки — 95 % интервал Уилсона. Данные: upg_sync_summary.json",
             color=MUTED, fontsize=7)
    fig.tight_layout(rect=(0, 0.03, 1, 1))
    fig.savefig(FIG / out)
    plt.close(fig)


def _perf(summary: dict, out: str) -> None:
    perf = summary["performance"]
    levels = ["L1", "L2", "L3"]
    fig, ax = plt.subplots(figsize=(7.2, 4.0), dpi=150)
    width = 0.36
    for i, (op, label) in enumerate((("python_to_blocks", "Python → блоки"), ("blocks_to_python", "блоки → Python"))):
        med = [perf[op][lv]["median_ms"] for lv in levels]
        p95 = [perf[op][lv]["p95_ms"] for lv in levels]
        xs = [j + (i - 0.5) * (width + 0.04) for j in range(len(levels))]
        ax.bar(xs, med, width=width, color=SERIES[i], label=f"{label}: медиана")
        ax.scatter(xs, p95, color=TEXT, marker="_", s=300, linewidths=2, zorder=3,
                   label="p95" if i == 0 else None)
    ax.set_xticks(range(len(levels)), levels)
    ax.set_ylabel("мс на файл", color=TEXT)
    ax.set_title("Время одного преобразования файла по уровням сложности", color=TEXT, fontsize=11, loc="left")
    ax.legend(frameon=False, labelcolor=TEXT)
    _style(ax)
    fig.tight_layout()
    fig.savefig(FIG / out)
    plt.close(fig)


def main() -> None:
    summary = json.loads((RESEARCH / "results" / "upg_sync_summary.json").read_text(encoding="utf-8"))
    FIG.mkdir(parents=True, exist_ok=True)
    _share_by_cycle(summary, [("L1", "L1"), ("L2", "L2"), ("L3", "L3")], "ast_e2e",
                    "Сквозное совпадение AST с эталоном по циклам", "upg_sync_ast_by_level.png")
    _share_by_cycle(summary, [("blocks_only", "полностью в блоках"), ("raw", "с сырым Python")], "ast_e2e",
                    "Сквозное совпадение AST: поддерживаемое подмножество и сырой Python",
                    "upg_sync_ast_raw_vs_blocks.png")
    _perf(summary, "upg_sync_perf.png")


if __name__ == "__main__":
    main()
