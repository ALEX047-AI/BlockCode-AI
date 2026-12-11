"""Ключевые API-тесты, повторно выполняемые в облачном режиме с вошедшим пользователем.

Тесты импортируются из исходных модулей без изменений; фикстуры — из ``tests/cloud/conftest.py``.
"""

from test_analysis_api import *  # noqa: F401,F403
from test_appbuilder import *  # noqa: F401,F403
from test_blocks_api import *  # noqa: F401,F403
from test_changesets import *  # noqa: F401,F403
from test_exec_api import *  # noqa: F401,F403
from test_import_export import *  # noqa: F401,F403
from test_legacy_api import *  # noqa: F401,F403
from test_projects_api import *  # noqa: F401,F403
from test_storage_settings import *  # noqa: F401,F403
from test_workflows_api import *  # noqa: F401,F403

# Тесты, поведение которых в облачном режиме намеренно иное (проверяется в test_accounts*.py):
# * test_cancel_active_run — запускает исполнение в потоке без контекста пользователя; в облаке это
#   ошибка программы (NoUserContext, «fail closed»), маршруты запускают потоки через spawn_context;
# * test_inbox_reads_runs_and_workflow_runs_if_present — в облаке «Входящие» не показывают запуски
#   без проекта-владельца (после удаления проекта);
# * test_unknown_project_404 (workflows) — в облаке любой несуществующий/чужой проект даёт 404 до маршрута,
#   в том числе для некорректного slug (локально — 422 invalid_project_id).
del test_cancel_active_run  # noqa: F821
del test_inbox_reads_runs_and_workflow_runs_if_present  # noqa: F821
del test_unknown_project_404  # noqa: F821
