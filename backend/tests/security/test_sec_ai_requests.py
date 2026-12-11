"""SEC-07: перехват идентификатора активного AI-запроса.

``request_id`` задаёт клиент. Запрос с идентификатором, уже занятым активным запросом другого
пользователя, перезаписывал запись реестра: владелец терял возможность отменить свой запрос
(404), а владельцем становился другой пользователь. Теперь занятый идентификатор → 409.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from typing import Any


def test_active_request_id_cannot_be_taken_over(cloud_user: Callable[..., Any]) -> None:
    from blockcode.ai import gateway

    alice = cloud_user("alice@example.org")
    bob = cloud_user("bob@example.org")
    rid = "req_alice0001"
    loop = asyncio.new_event_loop()
    task = loop.create_task(asyncio.sleep(3600))
    with gateway._req_lock:
        gateway._requests[rid] = (loop, task)
        gateway._request_owner[rid] = alice.user["id"]
    try:
        pid = bob.post("/api/v2/projects", json={"name": "B", "template_id": "empty_python"}).json()["id"]
        r = bob.post(f"/api/v2/projects/{pid}/ai/chat", json={"message": "hi", "request_id": rid})
        assert r.status_code == 409, r.text
        assert gateway.request_owner(rid) == alice.user["id"]
    finally:
        with gateway._req_lock:
            gateway._requests.pop(rid, None)
            gateway._request_owner.pop(rid, None)
        task.cancel()
        loop.run_until_complete(asyncio.gather(task, return_exceptions=True))
        loop.close()
