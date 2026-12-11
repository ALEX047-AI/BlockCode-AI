"""Конфигурация backend BlockCode (переменные окружения BLOCKCODE_*)."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

Mode = Literal["local", "cloud"]


def _env_mode() -> Mode:
    raw = os.environ.get("BLOCKCODE_MODE", "local").strip().lower()
    if raw in ("", "local"):
        return "local"
    if raw == "cloud":
        return "cloud"
    raise ValueError(f"BLOCKCODE_MODE: ожидается local или cloud, получено {raw!r}")


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ValueError(f"{name}: ожидается целое число, получено {raw!r}") from exc


def _env_flag(name: str, default: bool) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in ("1", "true", "yes", "on")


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

    # ------------------------------------------------------------------ режим (LOCAL/CLOUD)
    # local — один неявный пользователь без входа (поведение 2.0.0-rc.1); cloud — вход обязателен,
    # все проверки доступа на сервере (docs/DECISIONS/ADR-016, SECURITY.md «Аккаунты и облачный режим»).
    mode: Mode = field(default_factory=_env_mode)
    # Сессии: idle — скользящий срок бездействия, absolute — предельный срок жизни сессии.
    session_idle_hours: int = field(default_factory=lambda: _env_int("BLOCKCODE_SESSION_IDLE_HOURS", 7 * 24))
    session_absolute_days: int = field(default_factory=lambda: _env_int("BLOCKCODE_SESSION_ABSOLUTE_DAYS", 30))
    # Cookie Secure: auto — по схеме запроса (https или X-Forwarded-Proto от доверенного прокси), 1 — всегда, 0 — никогда.
    cookie_secure: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_COOKIE_SECURE", "auto").strip().lower())
    # Регистрация в облачном режиме: open — любой посетитель, closed — только через admin CLI.
    registration: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_REGISTRATION", "open").strip().lower())
    # Внешний адрес IDE для ссылок сброса пароля (например https://example.org/app). Пусто — ссылка
    # не формируется, администратор передаёт токен вручную.
    public_url: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_PUBLIC_URL", "").strip().rstrip("/"))
    password_reset_ttl_minutes: int = field(default_factory=lambda: _env_int("BLOCKCODE_RESET_TTL_MINUTES", 60))
    # Ограничение попыток входа/регистрации (окно в минутах и пороги)
    auth_window_minutes: int = field(default_factory=lambda: _env_int("BLOCKCODE_AUTH_WINDOW_MINUTES", 15))
    login_max_per_account: int = field(default_factory=lambda: _env_int("BLOCKCODE_LOGIN_MAX_PER_ACCOUNT", 5))
    login_max_per_ip: int = field(default_factory=lambda: _env_int("BLOCKCODE_LOGIN_MAX_PER_IP", 20))
    register_max_per_ip: int = field(default_factory=lambda: _env_int("BLOCKCODE_REGISTER_MAX_PER_IP", 5))
    # Квоты облачного режима (в local не применяются)
    quota_projects: int = field(default_factory=lambda: _env_int("BLOCKCODE_QUOTA_PROJECTS", 50))
    quota_project_bytes: int = field(default_factory=lambda: _env_int("BLOCKCODE_QUOTA_PROJECT_BYTES", 20 * 1024 * 1024))
    quota_file_bytes: int = field(default_factory=lambda: _env_int("BLOCKCODE_QUOTA_FILE_BYTES", 1024 * 1024))
    quota_runs_per_minute: int = field(default_factory=lambda: _env_int("BLOCKCODE_QUOTA_RUNS_PER_MINUTE", 30))
    quota_concurrent_runs: int = field(default_factory=lambda: _env_int("BLOCKCODE_QUOTA_CONCURRENT_RUNS", 2))
    # SMTP для писем восстановления доступа. Без BLOCKCODE_SMTP_HOST и BLOCKCODE_SMTP_FROM письма не отправляются.
    smtp_host: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_SMTP_HOST", "").strip())
    smtp_port: int = field(default_factory=lambda: _env_int("BLOCKCODE_SMTP_PORT", 587))
    smtp_user: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_SMTP_USER", "").strip())
    smtp_password: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_SMTP_PASSWORD", ""), repr=False)
    smtp_from: str = field(default_factory=lambda: os.environ.get("BLOCKCODE_SMTP_FROM", "").strip())
    smtp_starttls: bool = field(default_factory=lambda: _env_flag("BLOCKCODE_SMTP_STARTTLS", True))
    # Параметры, проигнорированные в облачном режиме (сообщаются в /api/v2/system и в журнале запуска)
    ignored_in_cloud: list[str] = field(default_factory=list)

    def __post_init__(self) -> None:
        if self.mode == "cloud":
            # Облачный backend: «loopback» и частные сети — это сеть сервера, а не компьютер пользователя
            # (SSRF во внутреннюю инфраструктуру). Тестовый провайдер в облаке недоступен.
            for name, attr in (("BLOCKCODE_ALLOW_LOOPBACK_AI", "allow_loopback_ai"),
                               ("BLOCKCODE_ALLOW_PRIVATE_AI", "allow_private_ai"),
                               ("BLOCKCODE_ENABLE_TEST_PROVIDER", "enable_test_provider")):
                if getattr(self, attr) and os.environ.get(name, "") not in ("", "0"):
                    self.ignored_in_cloud.append(name)
                setattr(self, attr, False)
            self.max_file_bytes = min(self.max_file_bytes, self.quota_file_bytes)

    @property
    def is_cloud(self) -> bool:
        return self.mode == "cloud"

    @property
    def smtp_configured(self) -> bool:
        return bool(self.smtp_host and self.smtp_from)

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
