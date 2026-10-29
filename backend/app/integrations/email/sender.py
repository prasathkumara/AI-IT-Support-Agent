"""Email sender — the ONE place that actually talks to an SMTP server.

WHAT THIS FILE DOES
-------------------
It exposes a single function, `send_email(...)`, that the rest of the app uses
to send a message. Everything about *how* email works (connecting to a mail
server, logging in, formatting the message) lives here and nowhere else.

WHY IT LIVES HERE (and not inside ticket_service)
    This is the "integration layer". Business code (ticket_service) decides
    WHEN and WHY to email someone. This file decides HOW the email is delivered.
    Keeping them apart means we can swap SMTP for SendGrid/SES later by editing
    only this file — the ticket logic never changes. Same reasoning as the
    embedding-provider and storage abstractions elsewhere in this project.

NEW CONCEPT: smtplib and EmailMessage (both built into Python)
    - `EmailMessage` builds a well-formed email (From, To, Subject, Body).
    - `smtplib.SMTP` opens a connection to the mail server and sends it.
    Because both ship with Python, this feature adds NO new dependency.

BEST-EFFORT BY DESIGN
    `send_email` NEVER raises on a delivery failure. It returns True on success
    and False on failure (logging the reason). That way, calling code — like
    creating a ticket — is never broken just because the mail server hiccuped.
    Losing a notification is acceptable; losing a ticket is not.
"""

import logging
import smtplib
from email.message import EmailMessage

from app.core.config import get_settings

# A module-level logger. Using logging (instead of print) is the standard way
# to record what happened; it can be filtered, formatted, and routed later.
logger = logging.getLogger(__name__)


def send_email(to: str, subject: str, body: str, reply_to: str | None = None) -> bool:
    """Send a plain-text email. Returns True if sent, False otherwise.

    Args:
        to:      recipient email address (e.g. the ticket requester).
        subject: the email subject line.
        body:    the plain-text message body.

    This function is BEST-EFFORT: any problem (email disabled, bad config,
    server down, auth failure) is logged and reported as a False return value,
    never raised. Callers can ignore the return value if they don't care.
    """
    settings = get_settings()

    # 1) If email isn't configured (no SMTP host), quietly skip. This lets the
    #    whole app run in local dev without a mail server. We log at INFO so
    #    it's visible but not alarming.
    if not settings.email_enabled:
        logger.info("Email disabled (no SMTP_HOST set); skipping email to %s", to)
        return False

    # 2) Build the message object. The "From" is smtp_from if provided,
    #    otherwise we fall back to the login user (a sensible default).
    message = EmailMessage()
    message["From"] = settings.smtp_from or settings.smtp_user
    message["To"] = to
    message["Subject"] = subject
    # Reply-To lets the recipient (e.g. the admin) reply straight to someone
    # else (e.g. the employee who raised the ticket), even though the email
    # is SENT from our system account. This is the deliverable way to do it.
    if reply_to:
        message["Reply-To"] = reply_to
    message.set_content(body)

    # 3) Connect, secure the connection, log in, and send. Everything that can
    #    go wrong with the network/server is caught so we never crash a caller.
    try:
        # `with` guarantees the connection is closed even if an error happens.
        with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as server:
            # NEW CONCEPT: STARTTLS.
            #   We connect in plain text, then upgrade the SAME connection to an
            #   encrypted one before sending the password. On port 587 this is
            #   the standard, secure handshake.
            server.starttls()
            # Only attempt login if credentials were provided. Some internal
            # relays accept mail without auth.
            if settings.smtp_user:
                server.login(settings.smtp_user, settings.smtp_password)
            server.send_message(message)
        logger.info("Sent email to %s (subject=%r)", to, subject)
        return True
    except Exception as exc:  # noqa: BLE001 - best-effort: log everything, raise nothing.
        # We deliberately catch broadly: the goal is "never let email break the
        # caller". We log the real error so you can debug it from the server logs.
        logger.warning("Failed to send email to %s: %s", to, exc)
        return False
