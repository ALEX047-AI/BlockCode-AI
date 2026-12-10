"""Живые проверки адаптеров на настоящих провайдерах — только бесплатные GET /models.

Пропускаются по умолчанию. Запуск вручную:
    BLOCKCODE_LIVE_TESTS=1 pytest tests/test_ai_live.py -m live
Никаких POST /chat/completions: платные запросы не отправляются.
"""

from __future__ import annotations

import asyncio
import os
from typing import Any

import pytest

from blockcode.ai import netpolicy, secrets
from blockcode.ai.models import AiParams, compute_kind
from blockcode.ai.providers import create_adapter
from blockcode.config import Settings, set_settings

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(os.environ.get("BLOCKCODE_LIVE_TESTS") != "1",
                       reason="живые тесты: задайте BLOCKCODE_LIVE_TESTS=1"),
]


@pytest.fixture(autouse=True)
def live_env(tmp_path: Any) -> None:
    set_settings(Settings(data_dir=tmp_path / "data"))
    secrets.reset_process_state()
    netpolicy.set_resolver_override(None)  # настоящий DNS + проверка IP


def test_live_openrouter_public_models() -> None:
    url = "https://openrouter.ai/api/v1"
    adapter = create_adapter("openrouter", base_url=url, api_key=None, kind=compute_kind("openrouter", url),
                             params=AiParams(timeout_sec=30, retries=1))
    listing = asyncio.run(adapter.list_models())
    assert len(listing.models) > 50
    priced = [m for m in listing.models if m.pricing is not None]
    assert priced, "у OpenRouter должны быть цены"
    assert all(m.pricing.in_per_1m >= 0 for m in priced)  # type: ignore[union-attr]
    with_ctx = [m for m in listing.models if m.context_length]
    assert len(with_ctx) > 50
    assert any("tools" in m.capabilities for m in listing.models)
    sample = next(m for m in priced if m.pricing and m.pricing.in_per_1m > 0)
    print(f"\nOpenRouter: моделей {len(listing.models)}, state={listing.state}, пример {sample.id}: "
          f"ctx={sample.context_length}, ${sample.pricing.in_per_1m}/${sample.pricing.out_per_1m} за 1M, "  # type: ignore[union-attr]
          f"caps={sample.capabilities}")


def test_live_mistral_models() -> None:
    url = "https://api.mistral.ai/v1"
    # В этой среде прокси сам подставляет авторизацию Mistral; "dummy" — фиктивный ключ
    adapter = create_adapter("mistral", base_url=url, api_key="dummy", kind=compute_kind("mistral", url),
                             params=AiParams(timeout_sec=30, retries=1))
    listing = asyncio.run(adapter.list_models())
    assert listing.models and listing.state == "partial"
    ids = {m.id for m in listing.models}
    assert any("codestral" in i or "mistral" in i for i in ids)
    assert all(m.pricing is None for m in listing.models)
    sample = next((m for m in listing.models if "codestral" in m.id), listing.models[0])
    print(f"\nMistral: моделей {len(listing.models)}, пример {sample.id}: ctx={sample.context_length}, "
          f"caps={sample.capabilities}")
