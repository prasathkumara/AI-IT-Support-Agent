"""Email integration package.

This package holds the "HOW email is sent" code, kept separate from business
logic (like ticket_service). The rest of the app only imports `send_email`
from here and never touches SMTP directly.
"""

from app.integrations.email.sender import send_email

__all__ = ["send_email"]
