"""Manual test: send ONE real email using your .env SMTP settings.

HOW TO USE
    1. Fill these in your backend/.env file:
         SMTP_HOST=smtp.gmail.com
         SMTP_PORT=587
         SMTP_USER=you@gmail.com
         SMTP_PASSWORD=your-google-app-password
         SMTP_FROM=you@gmail.com
    2. Run (from the backend folder, with the venv active):
         python scripts/send_test_email.py you@example.com
       If you omit the address, it sends to SMTP_USER (i.e. yourself).

This is a THROWAWAY dev script, not part of the app. It just proves your SMTP
settings work before you rely on ticket emails.
"""

import sys

from app.core.config import get_settings
from app.integrations.email import send_email


def main() -> None:
    settings = get_settings()

    # Default the recipient to your own SMTP user so a bare run emails yourself.
    recipient = sys.argv[1] if len(sys.argv) > 1 else settings.smtp_user

    if not settings.email_enabled:
        print("Email is DISABLED: set SMTP_HOST in backend/.env first.")
        return
    if not recipient:
        print("No recipient: pass an address, e.g. python scripts/send_test_email.py you@example.com")
        return

    print(f"Sending a test email to {recipient} via {settings.smtp_host}...")
    ok = send_email(
        to=recipient,
        subject="Test email from AI IT Support",
        body="If you're reading this, your SMTP settings work. 🎉",
    )
    print("Result:", "SENT ✅" if ok else "FAILED ❌ (check the log line above)")


if __name__ == "__main__":
    main()
