"""Профили AI-подключений и состояние AI Gateway в SQLite.

В БД нет API-ключей: профиль хранит только непрозрачный ``key_ref`` (см. ``ai/secrets.py``).
Здесь же: глобальное включение AI, активный профиль, назначения функциям, кэш списков
моделей (24 ч), журнал подключений и политика AI для проекта.
"""

from __future__ import annotations

import json
import secrets as pysecrets
import time
from typing import Any

from ..errors import NotFound, ValidationFailed
from ..storage.db import get_conn, register_schema, transaction
from . import netpolicy
from .models import (
    FEATURES,
    AiParams,
    AiParamsOverride,
    AiProfile,
    AiProfileInput,
    ConnectionKind,
    ConnectionLogEntry,
    FeatureAssignment,
    ModelInfo,
    ProjectAiPolicy,
    compute_kind,
    now_iso,
)
from .secrets import get_store, redact

MODEL_CACHE_TTL_SEC = 24 * 3600
MAX_LOG_ROWS = 1000

register_schema("ai", """
CREATE TABLE IF NOT EXISTS ai_profiles (
    id TEXT PRIMARY KEY, data TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_assignments (feature TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ai_model_cache (
    profile_id TEXT PRIMARY KEY, data TEXT NOT NULL, state TEXT NOT NULL, fetched_at REAL NOT NULL);
CREATE TABLE IF NOT EXISTS ai_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, profile_id TEXT, provider TEXT,
    operation TEXT NOT NULL, status TEXT NOT NULL, latency_ms INTEGER, detail TEXT);
CREATE TABLE IF NOT EXISTS ai_project_policy (project_id TEXT PRIMARY KEY, data TEXT NOT NULL);
""")
# OPE-005: AI-профили, состояние, назначения и журнал принадлежат пользователю. Существующие записи
# переходят локальному пользователю ('local'); прежние таблицы ai_state/ai_assignments сохраняются.
register_schema("ai_owner", """
ALTER TABLE ai_profiles ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
CREATE INDEX IF NOT EXISTS idx_ai_profiles_owner ON ai_profiles(owner_id);
ALTER TABLE ai_logs ADD COLUMN owner_id TEXT NOT NULL DEFAULT 'local';
CREATE INDEX IF NOT EXISTS idx_ai_logs_owner ON ai_logs(owner_id, id);
CREATE TABLE IF NOT EXISTS ai_user_state (
    owner_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (owner_id, key));
INSERT OR IGNORE INTO ai_user_state(owner_id, key, value) SELECT 'local', key, value FROM ai_state;
CREATE TABLE IF NOT EXISTS ai_user_assignments (
    owner_id TEXT NOT NULL, feature TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (owner_id, feature));
INSERT OR IGNORE INTO ai_user_assignments(owner_id, feature, data) SELECT 'local', feature, data FROM ai_assignments;
""")


def _owner() -> str:
    from ..accounts.context import current_user_id

    return current_user_id()

_STORED_FIELDS = {"id", "name", "provider", "kind", "base_url", "key_storage", "key_ref", "default_model",
                  "language", "params", "custom", "status", "last_checked_at", "latency_ms"}


# ---------------------------------------------------------------------- helpers

def _adapter_cls(provider: str) -> Any:
    from .providers import adapter_class

    return adapter_class(provider)


def _hydrate(data: dict[str, Any]) -> AiProfile:
    profile = AiProfile.model_validate(data)
    cls = _adapter_cls(profile.provider) if profile.provider != "test" else None
    key_required = cls.key_required if cls is not None else False
    profile.has_key = get_store().has(profile.key_ref)
    profile.is_test = profile.provider == "test"
    if key_required and not profile.has_key:
        # Ключа нет (например, session-ключ потерян при перезапуске) — профиль не настроен
        profile.status = "unconfigured"
    try:
        profile.warnings = netpolicy.check_url_syntax(profile.base_url, profile.kind).warnings
    except netpolicy.NetPolicyError as exc:
        profile.warnings = [str(exc)]
    if profile.key_storage == "browser_encrypted" and not profile.has_key:
        profile.warnings.append("Ключ хранится в браузере: передайте его backend на время сессии")
    return profile


def _store_profile(conn: Any, profile: AiProfile, *, created: bool = False) -> None:
    data = profile.model_dump(mode="json", include=_STORED_FIELDS)
    now = now_iso()
    if created:
        pos = conn.execute("SELECT COALESCE(MAX(position), 0) + 1 FROM ai_profiles").fetchone()[0]
        conn.execute("INSERT INTO ai_profiles(id, data, position, created_at, updated_at, owner_id)"
                     " VALUES(?,?,?,?,?,?)", (profile.id, json.dumps(data), pos, now, now, _owner()))
    else:
        conn.execute("UPDATE ai_profiles SET data=?, updated_at=? WHERE id=? AND owner_id=?",
                     (json.dumps(data), now, profile.id, _owner()))


def _raw(profile_id: str) -> dict[str, Any]:
    row = get_conn().execute("SELECT data FROM ai_profiles WHERE id=? AND owner_id=?",
                             (profile_id, _owner())).fetchone()
    if row is None:
        raise NotFound(f"AI-профиль {profile_id} не найден", code="profile_not_found")
    data: dict[str, Any] = json.loads(row["data"])
    return data


def _validated_target(inp: AiProfileInput) -> tuple[str, ConnectionKind]:
    cls = _adapter_cls(inp.provider)
    base_url = netpolicy.normalize_base_url(inp.base_url or cls.default_base_url)
    if not base_url:
        raise ValidationFailed("Для этого провайдера нужно указать Base URL", code="base_url_required")
    kind = compute_kind(inp.provider, base_url)
    try:
        netpolicy.check_url_syntax(base_url, kind)
    except netpolicy.NetPolicyError as exc:
        raise ValidationFailed(str(exc), code="url_forbidden") from None
    if inp.provider == "custom" and inp.custom is None:
        inp.custom = None
    return base_url, kind


# ---------------------------------------------------------------------- profiles

def list_profiles() -> list[AiProfile]:
    rows = get_conn().execute("SELECT data FROM ai_profiles WHERE owner_id=? ORDER BY position, created_at",
                              (_owner(),)).fetchall()
    return [_hydrate(json.loads(r["data"])) for r in rows]


def get_profile(profile_id: str) -> AiProfile:
    return _hydrate(_raw(profile_id))


def profile_exists(profile_id: str) -> bool:
    return get_conn().execute("SELECT 1 FROM ai_profiles WHERE id=? AND owner_id=?",
                              (profile_id, _owner())).fetchone() is not None


def create_profile(inp: AiProfileInput) -> AiProfile:
    base_url, kind = _validated_target(inp)
    profile = AiProfile(id="aip_" + pysecrets.token_hex(6), name=inp.name, provider=inp.provider, kind=kind,
                        base_url=base_url, key_storage=inp.key_storage, default_model=inp.default_model,
                        language=inp.language, params=inp.params, custom=inp.custom)
    if inp.api_key:
        try:
            profile.key_ref = get_store().put(inp.api_key, inp.key_storage)
        except ValueError as exc:
            raise ValidationFailed(str(exc), code="invalid_key_format") from None
    with transaction() as conn:
        _store_profile(conn, profile, created=True)
        if _state_get(conn, "active_profile_id") is None:
            _state_set(conn, "active_profile_id", profile.id)
    return get_profile(profile.id)


def update_profile(profile_id: str, inp: AiProfileInput) -> AiProfile:
    current = AiProfile.model_validate(_raw(profile_id))
    base_url, kind = _validated_target(inp)
    target_changed = (current.provider, current.base_url) != (inp.provider, base_url)
    store = get_store()
    key_ref = current.key_ref
    if inp.api_key:
        try:
            key_ref = store.put(inp.api_key, inp.key_storage, key_ref)
        except ValueError as exc:
            raise ValidationFailed(str(exc), code="invalid_key_format") from None
    elif key_ref and inp.key_storage != current.key_storage:
        existing = store.get(key_ref)
        key_ref = store.put(existing, inp.key_storage, key_ref) if existing else None
    updated = current.model_copy(update={
        "name": inp.name, "provider": inp.provider, "kind": kind, "base_url": base_url,
        "key_storage": inp.key_storage, "key_ref": key_ref, "default_model": inp.default_model,
        "language": inp.language, "params": inp.params, "custom": inp.custom,
    })
    if target_changed or inp.api_key:
        updated.status = "unconfigured"
        updated.last_checked_at = None
        updated.latency_ms = None
    with transaction() as conn:
        _store_profile(conn, updated)
        if target_changed or inp.api_key:
            conn.execute("DELETE FROM ai_model_cache WHERE profile_id=?", (profile_id,))
    return get_profile(profile_id)


def delete_profile(profile_id: str) -> None:
    current = AiProfile.model_validate(_raw(profile_id))
    get_store().delete(current.key_ref)
    with transaction() as conn:
        owner = _owner()
        conn.execute("DELETE FROM ai_profiles WHERE id=? AND owner_id=?", (profile_id, owner))
        conn.execute("DELETE FROM ai_model_cache WHERE profile_id=?", (profile_id,))
        conn.execute("DELETE FROM ai_user_assignments WHERE owner_id=? AND json_extract(data, '$.profile_id')=?",
                     (owner, profile_id))
        if _state_get(conn, "active_profile_id") == profile_id:
            row = conn.execute("SELECT id FROM ai_profiles WHERE owner_id=? ORDER BY position LIMIT 1",
                               (owner,)).fetchone()
            if row is None:
                conn.execute("DELETE FROM ai_user_state WHERE owner_id=? AND key='active_profile_id'", (owner,))
            else:
                _state_set(conn, "active_profile_id", row["id"])


def duplicate_profile(profile_id: str) -> AiProfile:
    current = AiProfile.model_validate(_raw(profile_id))
    store = get_store()
    key = store.get(current.key_ref)
    copy = current.model_copy(update={"id": "aip_" + pysecrets.token_hex(6), "name": f"{current.name} (копия)"[:80],
                                      "key_ref": store.put(key, current.key_storage) if key else None})
    with transaction() as conn:
        _store_profile(conn, copy, created=True)
    return get_profile(copy.id)


def set_key(profile_id: str, api_key: str, storage: str) -> AiProfile:
    current = AiProfile.model_validate(_raw(profile_id))
    # Ключ из браузерного хранилища backend держит только в памяти сессии
    key_storage = "browser_encrypted" if (storage == "session" and current.key_storage == "browser_encrypted") \
        else storage
    try:
        ref = get_store().put(api_key, key_storage, current.key_ref)
    except ValueError as exc:
        raise ValidationFailed(str(exc), code="invalid_key_format") from None
    updated = current.model_copy(update={"key_ref": ref, "key_storage": key_storage, "status": "unconfigured",
                                         "last_checked_at": None, "latency_ms": None})
    with transaction() as conn:
        _store_profile(conn, updated)
        conn.execute("DELETE FROM ai_model_cache WHERE profile_id=?", (profile_id,))
    return get_profile(profile_id)


def delete_key(profile_id: str) -> AiProfile:
    current = AiProfile.model_validate(_raw(profile_id))
    get_store().delete(current.key_ref)
    updated = current.model_copy(update={"key_ref": None, "status": "unconfigured"})
    with transaction() as conn:
        _store_profile(conn, updated)
    return get_profile(profile_id)


def get_api_key(profile: AiProfile) -> str | None:
    """Только для адаптеров внутри gateway. Никогда не возвращается через API."""
    return get_store().get(profile.key_ref)


def set_status(profile_id: str, status: str, latency_ms: int | None = None) -> None:
    try:
        current = AiProfile.model_validate(_raw(profile_id))
    except NotFound:
        return
    updated = current.model_copy(update={"status": status, "last_checked_at": now_iso(),
                                         "latency_ms": latency_ms if latency_ms is not None else current.latency_ms})
    with transaction() as conn:
        _store_profile(conn, updated)


def export_profiles() -> dict[str, Any]:
    """Экспорт профилей без ключей и без key_ref."""
    items = []
    for p in list_profiles():
        items.append(p.model_dump(mode="json", exclude={"key_ref", "has_key", "status", "last_checked_at",
                                                        "latency_ms", "warnings", "is_test"}))
    return {"format": "blockcode-ai-profiles/1", "exported_at": now_iso(), "profiles": items,
            "assignments": [a.model_dump(mode="json") for a in get_assignments()],
            "note": "Ключи API не экспортируются"}


# ---------------------------------------------------------------------- state

def _state_get(conn: Any, key: str) -> str | None:
    row = conn.execute("SELECT value FROM ai_user_state WHERE owner_id=? AND key=?", (_owner(), key)).fetchone()
    return None if row is None else str(row["value"])


def _state_set(conn: Any, key: str, value: str) -> None:
    conn.execute("INSERT OR REPLACE INTO ai_user_state(owner_id, key, value) VALUES(?, ?, ?)", (_owner(), key, value))


def is_enabled() -> bool:
    return _state_get(get_conn(), "enabled") != "0"


def set_enabled(enabled: bool) -> None:
    with transaction() as conn:
        _state_set(conn, "enabled", "1" if enabled else "0")


def get_active_id() -> str | None:
    return _state_get(get_conn(), "active_profile_id")


def set_active(profile_id: str) -> AiProfile:
    _raw(profile_id)
    with transaction() as conn:
        _state_set(conn, "active_profile_id", profile_id)
    return get_profile(profile_id)


# ---------------------------------------------------------------------- assignments

def get_assignments() -> list[FeatureAssignment]:
    rows = get_conn().execute("SELECT data FROM ai_user_assignments WHERE owner_id=?", (_owner(),)).fetchall()
    items = [FeatureAssignment.model_validate(json.loads(r["data"])) for r in rows]
    return sorted(items, key=lambda a: FEATURES.index(a.feature))


def put_assignments(items: list[FeatureAssignment]) -> list[FeatureAssignment]:
    seen: set[str] = set()
    for item in items:
        if item.feature in seen:
            raise ValidationFailed(f"Функция {item.feature} назначена дважды", code="duplicate_feature")
        seen.add(item.feature)
        profile = get_profile(item.profile_id)
        model = item.model or profile.default_model
        effective = merge_params(profile.params, item.params_override)
        problems = validate_params_for_model(effective, cached_model_info(profile.id, model))
        if problems:
            raise ValidationFailed("Параметры не подходят для модели", code="invalid_params",
                                   details={"feature": item.feature, "problems": problems})
    with transaction() as conn:
        owner = _owner()
        conn.execute("DELETE FROM ai_user_assignments WHERE owner_id=?", (owner,))
        for item in items:
            conn.execute("INSERT INTO ai_user_assignments(owner_id, feature, data) VALUES(?, ?, ?)",
                         (owner, item.feature, json.dumps(item.model_dump(mode="json"))))
    return get_assignments()


def get_assignment(feature: str) -> FeatureAssignment | None:
    row = get_conn().execute("SELECT data FROM ai_user_assignments WHERE owner_id=? AND feature=?",
                             (_owner(), feature)).fetchone()
    return None if row is None else FeatureAssignment.model_validate(json.loads(row["data"]))


def merge_params(base: AiParams, override: AiParamsOverride | None) -> AiParams:
    """Параметры профиля с переопределением из назначения функции."""
    if override is None:
        return base
    return base.model_copy(update=override.model_dump(exclude_none=True))


def validate_params_for_model(params: AiParams, model: ModelInfo | None) -> list[str]:
    problems: list[str] = []
    if model is not None and model.context_length:
        if params.max_tokens > model.context_length:
            problems.append(f"max_tokens ({params.max_tokens}) больше контекста модели ({model.context_length})")
        if params.context_limit > model.context_length:
            problems.append(f"Лимит контекста ({params.context_limit}) больше контекста модели "
                            f"({model.context_length})")
    if params.max_tokens >= params.context_limit:
        problems.append(f"max_tokens ({params.max_tokens}) должен быть меньше лимита контекста "
                        f"({params.context_limit})")
    return problems


# ---------------------------------------------------------------------- model cache

def get_cached_models(profile_id: str, *, max_age: float = MODEL_CACHE_TTL_SEC) -> tuple[list[ModelInfo], str, float] | None:
    row = get_conn().execute("SELECT data, state, fetched_at FROM ai_model_cache WHERE profile_id=?",
                             (profile_id,)).fetchone()
    if row is None or time.time() - float(row["fetched_at"]) > max_age:
        return None
    models = [ModelInfo.model_validate(m) for m in json.loads(row["data"])]
    return models, str(row["state"]), float(row["fetched_at"])


def put_cached_models(profile_id: str, models: list[ModelInfo], state: str, fetched_at: float | None = None) -> float:
    ts = fetched_at if fetched_at is not None else time.time()
    with transaction() as conn:
        conn.execute("INSERT OR REPLACE INTO ai_model_cache(profile_id, data, state, fetched_at) VALUES(?,?,?,?)",
                     (profile_id, json.dumps([m.model_dump(mode="json") for m in models]), state, ts))
    return ts


def cached_model_info(profile_id: str, model_id: str | None) -> ModelInfo | None:
    if not model_id:
        return None
    cached = get_cached_models(profile_id)
    if cached is None:
        return None
    return next((m for m in cached[0] if m.id == model_id), None)


# ---------------------------------------------------------------------- log

def add_log(*, profile_id: str | None, provider: str | None, operation: str, status: str,
            latency_ms: int | None = None, detail: str | None = None) -> None:
    """Запись журнала: только метаданные. detail проходит redact и обрезается."""
    safe = redact(detail)[:300] if detail else None
    owner = _owner()
    with transaction() as conn:
        conn.execute("INSERT INTO ai_logs(at, profile_id, provider, operation, status, latency_ms, detail, owner_id) "
                     "VALUES(?,?,?,?,?,?,?,?)",
                     (now_iso(), profile_id, provider, operation, status, latency_ms, safe, owner))
        conn.execute("DELETE FROM ai_logs WHERE owner_id=? AND id NOT IN (SELECT id FROM ai_logs WHERE owner_id=?"
                     " ORDER BY id DESC LIMIT ?)", (owner, owner, MAX_LOG_ROWS))


def list_logs(limit: int = 200) -> list[ConnectionLogEntry]:
    rows = get_conn().execute("SELECT * FROM ai_logs WHERE owner_id=? ORDER BY id DESC LIMIT ?",
                              (_owner(), limit)).fetchall()
    return [ConnectionLogEntry(id=r["id"], at=r["at"], profile_id=r["profile_id"], provider=r["provider"],
                               operation=r["operation"], status=r["status"], latency_ms=r["latency_ms"],
                               detail=r["detail"]) for r in rows]


# ---------------------------------------------------------------------- project policy

def get_policy(project_id: str) -> ProjectAiPolicy:
    row = get_conn().execute("SELECT data FROM ai_project_policy WHERE project_id=?", (project_id,)).fetchone()
    if row is None:
        return ProjectAiPolicy()
    return ProjectAiPolicy.model_validate(json.loads(row["data"]))


def put_policy(project_id: str, policy: ProjectAiPolicy) -> ProjectAiPolicy:
    for pid in ([policy.profile_id] if policy.profile_id else []) + policy.fallback_chain:
        if not profile_exists(pid):
            raise ValidationFailed(f"AI-профиль {pid} не найден", code="profile_not_found")
    with transaction() as conn:
        conn.execute("INSERT OR REPLACE INTO ai_project_policy(project_id, data) VALUES(?, ?)",
                     (project_id, json.dumps(policy.model_dump(mode="json"))))
    return policy
