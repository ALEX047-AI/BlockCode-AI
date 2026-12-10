"""Конфигурация backend BlockCode (переменные окружения BLOCKCODE_*)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _default_data_dir() -> Path:
    env = os.environ.get("BLOCKCODE_DATA_DIR")
    if env:
        return Path(env).expanduser().resolve()
    return (Path.home() / ".blockcode").resolve()


@dataclass
class Settings:
    data_dir: Path = field(default_factory=_default_data_dir)
    host: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(os.environ.get("BLOCKCODE_PORT", "8765")))
    # Максимальный размер тела запроса (байт) и импортируемого архива
    max_request_bytes: int = 8 * 1024 * 1024
    max_import_bytes: int = 50 * 1024 * 1024
    max_import_files: int = 2000
    max_file_bytes: int = 2 * 1024 * 1024
    # Разрешить AI-подключения к loopback (Ollama на той же машине, что и backend)
    allow_loopback_ai: bool = field(default_factory=lambda: os.environ.get("BLOCKCODE_ALLOW_LOOPBACK_AI", "1") == "1")
    # Разрешить AI-подключения к адресам частных сетей (свой сервер в LAN)
    allow_private_ai: bool = field(default_factory=lambda: os.environ.get("BLOCKCODE_ALLOW_PRIVATE_AI", "0") == "1")
    # Тестовый AI-провайдер (только для автотестов, в UI помечается как тестовый)
    enable_test_provider: bool = field(default_factory=lambda: os.environ.get("BLOCKCODE_ENABLE_TEST_PROVIDER", "0") == "1")
    cors_origins: list[str] = field(default_factory=lambda: [o for o in os.environ.get(
        "BLOCKCODE_CORS_ORIGINS", "http://127.0.0.1:5173,http://localhost:5173").split(",") if o])
    # Допустимые значения заголовка Host (защита от DNS rebinding: чужая страница, чьё доменное имя
    # указывает на 127.0.0.1, не должна получать доступ к локальному backend). «testserver» — имя хоста
    # тестового клиента Starlette. «*» отключает проверку; при BLOCKCODE_HOST вне loopback проверка
    # не выполняется, если список не задан явно.
    allowed_hosts: list[str] = field(default_factory=lambda: [h.strip().lower() for h in os.environ.get(
        "BLOCKCODE_ALLOWED_HOSTS", "127.0.0.1,localhost,::1,testserver").split(",") if h.strip()])

    def ensure_dirs(self) -> None:
        self.data_dir.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(self.data_dir, 0o700)
        except OSError:
            pass


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings()
        _settings.ensure_dirs()
    return _settings


def set_settings(settings: Settings) -> None:
    """Используется тестами для изоляции каталога данных."""
    global _settings
    settings.ensure_dirs()
    _settings = settings
