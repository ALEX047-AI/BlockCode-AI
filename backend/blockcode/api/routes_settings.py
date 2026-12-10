"""Глобальные настройки и входящие (CONTRACT §7)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Body

from ..storage import settings as settings_store

router = APIRouter()


@router.get("/settings", summary="Глобальные настройки")
def get_settings() -> dict[str, Any]:
    return settings_store.get_global_settings()


@router.put("/settings", summary="Изменить глобальные настройки (частично или целиком)")
def put_settings(body: dict[str, Any] = Body(...)) -> dict[str, Any]:
    return settings_store.update_global_settings(body)


@router.get("/inbox", summary="Входящие: changesets, неудачные запуски, ожидающие одобрения")
def get_inbox() -> list[dict[str, Any]]:
    return settings_store.inbox()
