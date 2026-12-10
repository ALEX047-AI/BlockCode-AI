"""Запуск экспериментов против исходного кода продукта на коммите ``BASELINE_COMMIT`` (до исправлений).

Пакет ``blockcode`` коммита извлекается ``git archive`` во временный каталог; эксперимент запускается
отдельным процессом с этим каталогом в качестве текущего (``python -m`` ставит текущий каталог первым
в ``sys.path``, поэтому импортируется ``blockcode`` коммита, а не установленный editable-пакет).
Используемый пакет фиксируется в результатах (поле ``analyzer_module``/``blockcode_path``).
"""

from __future__ import annotations

import os
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

from .common import BACKEND, BASELINE_COMMIT, REPO


def prepare(commit: str = BASELINE_COMMIT) -> Path | None:
    """Каталог ``<tmp>/backend`` с пакетом ``blockcode`` указанного коммита или None, если git недоступен."""
    dest = Path(tempfile.gettempdir()) / f"bc-research-baseline-{commit}"
    backend = dest / "backend"
    if (backend / "blockcode" / "__init__.py").exists():
        return backend
    dest.mkdir(parents=True, exist_ok=True)
    archive = dest / "src.tar"
    try:
        with archive.open("wb") as fh:
            subprocess.run(["git", "-C", str(REPO), "archive", commit, "backend/blockcode"], stdout=fh, check=True,
                           timeout=120)
    except (OSError, subprocess.SubprocessError):
        return None
    with tarfile.open(archive) as tar:
        tar.extractall(dest, filter="data")
    archive.unlink()
    return backend


def run_module(module: str, *args: str, timeout: float = 3600) -> subprocess.CompletedProcess[str] | None:
    backend = prepare()
    if backend is None:
        return None
    env = dict(os.environ, PYTHONPATH=str(BACKEND), PYTHONDONTWRITEBYTECODE="1")
    return subprocess.run([sys.executable, "-m", module, *args], cwd=str(backend), env=env, capture_output=True,
                          text=True, timeout=timeout)
