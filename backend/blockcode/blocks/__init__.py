"""Block Studio: словарь блоков, импорт Python → блоки, эталонный генератор блоки → Python, согласование.

* :mod:`.vocabulary` — словарь типов блоков (``vocabulary.json``) и таблица поддерживаемых конструкций;
* :mod:`.py2blocks` — Python → рабочее пространство Blockly (``python_to_blocks``);
* :mod:`.blocks2py` — рабочее пространство Blockly → Python (``blocks_to_python``);
* :mod:`.sync` — модель согласования (``detect_divergence``) и вклад в UPG (Block —MAPS_TO→ код);
* :mod:`.store` — история состояний блоков.
"""

from .blocks2py import GenResult, blocks_to_python
from .py2blocks import ImportResult, python_to_blocks
from .sync import detect_divergence

__all__ = ["GenResult", "ImportResult", "blocks_to_python", "detect_divergence", "python_to_blocks"]
