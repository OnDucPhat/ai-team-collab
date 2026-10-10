"""Server-only SMTP delivery for account recovery."""

import logging
import os
import smtplib
import ssl
from dataclasses import dataclass, field
from email.message import EmailMessage
from urllib.parse import urlsplit

from pydantic import EmailStr, TypeAdapter, ValidationError

logger = logging.getLogger(__name__)


class MailConfigurationError(RuntimeError):
    pass


@dataclass(frozen=True)
class MailSettings:
    host: str
    port: int
    security: str
    sender: str
    frontend_url: str
    username: str = field(repr=False)
    password: str = field(repr=False)


def mail_settings() -> MailSettings:
    host = os.environ.get("SMTP_HOST", "").strip()
    security = os.environ.get("SMTP_SECURITY", "starttls").lower()
    username = os.environ.get("SMTP_USERNAME", "")
    password = os.environ.get("SMTP_PASSWORD", "")
    frontend_url = os.environ.get("FRONTEND_URL", "").rstrip("/")
    try:
        port = int(os.environ.get("SMTP_PORT", "465" if security == "tls" else "587"))
        sender = str(
            TypeAdapter(EmailStr).validate_python(os.environ.get("SMTP_FROM", ""))
        )
        url = urlsplit(frontend_url)
        _ = url.port
    except (ValueError, ValidationError) as error:
        raise MailConfigurationError("Invalid email configuration.") from error
    if (
        not host
        or security not in {"starttls", "tls", "none"}
        or not 1 <= port <= 65535
        or bool(username) != bool(password)
        or not url.hostname
        or url.username is not None
        or url.password is not None
        or url.query
        or url.fragment
        or url.path
        or not (
            url.scheme == "https"
            or (
                url.scheme == "http"
                and url.hostname in {"localhost", "127.0.0.1", "::1"}
            )
        )
    ):
        raise MailConfigurationError("Invalid email configuration.")
    return MailSettings(host, port, security, sender, frontend_url, username, password)


def send_reset_mail(settings: MailSettings, recipient: str, token: str) -> None:
    message = EmailMessage()
    message["Subject"] = "Reset your 6Agents password"
    message["From"] = settings.sender
    message["To"] = recipient
    # Fragments stay out of HTTP access logs and Referer headers.
    message.set_content(
        "We received a request to reset your 6Agents password.\n\n"
        f"{settings.frontend_url}/reset-password#token={token}\n\n"
        "This link expires in 30 minutes and can be used once. "
        "Only the most recently requested link works.\n"
        "If you did not request this, you can ignore this email.\n"
    )
    send_mail(settings, message)


def send_mail(settings: MailSettings, message: EmailMessage) -> None:
    """Use the same SMTP transport for recovery and workspace invitations."""
    try:
        if settings.security == "tls":
            server = smtplib.SMTP_SSL(
                settings.host,
                settings.port,
                timeout=10,
                context=ssl.create_default_context(),
            )
        else:
            server = smtplib.SMTP(settings.host, settings.port, timeout=10)
        with server:
            if settings.security == "starttls":
                server.starttls(context=ssl.create_default_context())
            if settings.username:
                server.login(settings.username, settings.password)
            server.send_message(message)
    except (OSError, smtplib.SMTPException):
        # Delivery runs after the generic response. Never log tokens, addresses,
        # SMTP replies, or credentials; a transport error must not reveal users.
        logger.error("Email delivery failed.")
