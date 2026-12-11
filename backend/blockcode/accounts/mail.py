"""Отправка писем восстановления доступа через SMTP.

Письма отправляются только при заданных ``BLOCKCODE_SMTP_HOST`` и ``BLOCKCODE_SMTP_FROM``.
Без них функция восстановления по почте считается недоступной (``/api/v2/system`` →
``features.password_reset_email = false``), и никаких сообщений «письмо отправлено» не выдаётся.
"""

from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage

from ..config import get_settings

log = logging.getLogger("blockcode.accounts.mail")


class MailUnavailable(Exception):
    """SMTP не настроен или отправка не удалась."""


def send_password_reset(to: str, link_or_token: str, ttl_minutes: int) -> None:
    settings = get_settings()
    if not settings.smtp_configured:
        raise MailUnavailable("Почтовый сервис не настроен")
    msg = EmailMessage()
    msg["Subject"] = "BlockCode AI: сброс пароля"
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg.set_content(
        "Здравствуйте!\n\nДля вашей учётной записи BlockCode AI запрошен сброс пароля.\n"
        f"Ссылка (или токен) для сброса, действует {ttl_minutes} мин.:\n\n{link_or_token}\n\n"
        "Если вы не запрашивали сброс, просто проигнорируйте это письмо.\n")
    try:
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as smtp:
            if settings.smtp_starttls:
                smtp.starttls(context=ssl.create_default_context())
            if settings.smtp_user:
                smtp.login(settings.smtp_user, settings.smtp_password)
            smtp.send_message(msg)
    except (OSError, smtplib.SMTPException) as exc:
        # Адрес получателя и токен в журнал не пишутся
        log.warning("Не удалось отправить письмо сброса пароля: %s", type(exc).__name__)
        raise MailUnavailable("Не удалось отправить письмо") from exc
