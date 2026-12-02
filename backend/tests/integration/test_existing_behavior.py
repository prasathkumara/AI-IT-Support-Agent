"""Integration tests: behaviour that existed before auth must still work.

Adding login must not break the old features: ticket emails, the chat reply
shape, and CORS for the browser frontend.

NEW CONCEPT: stubbing (monkeypatch)
    We replace `send_email` with a fake that just records its arguments, so
    tests never touch a real mail server and we can check who would be emailed.
"""

import smtplib

import pytest
from fastapi.testclient import TestClient

from app.core import security
from app.core.config import get_settings
from app.main import app
from app.models.user import User, UserRole
from app.repositories import user_repository
from app.services import conversation_service, ticket_service

PASSWORD = "Sup3rSecret99"
ADMIN_INBOX = "it-admin@example.com"


@pytest.fixture
def client(mongo_db):
    user_repository.ensure_indexes()
    return TestClient(app)


def _headers(client, email) -> dict:
    token = client.post(
        "/auth/login", json={"email": email, "password": PASSWORD}
    ).json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def employee_headers(client):
    client.post(
        "/auth/register",
        json={"name": "Emp", "email": "emp@example.com", "password": PASSWORD},
    )
    return _headers(client, "emp@example.com")


@pytest.fixture
def admin_headers(client):
    user_repository.create(
        User(
            name="Adm",
            email="adm@example.com",
            password_hash=security.hash_password(PASSWORD),
            role=UserRole.ADMIN,
        )
    )
    return _headers(client, "adm@example.com")


@pytest.fixture
def admin_inbox(monkeypatch):
    """Configure SUPPORT_ADMIN_EMAIL (settings are cached, so clear the cache)."""
    monkeypatch.setenv("SUPPORT_ADMIN_EMAIL", ADMIN_INBOX)
    get_settings.cache_clear()


@pytest.fixture
def sent(monkeypatch):
    """Stub send_email and record each call as (to, subject, body, reply_to)."""
    calls: list = []

    def fake_send(to, subject, body, reply_to=None):
        calls.append((to, subject, body, reply_to))
        return True

    monkeypatch.setattr(ticket_service, "send_email", fake_send)
    return calls


def _create(client, headers) -> dict:
    response = client.post(
        "/tickets", json={"subject": "s", "description": "d"}, headers=headers
    )
    assert response.status_code == 201
    return response.json()


class TestTicketEmails:
    """Requirements 10.1, 10.2, 10.3."""

    def test_new_ticket_alert_goes_to_admin_with_caller_as_reply_to(
        self, client, employee_headers, admin_inbox, sent
    ):
        _create(client, employee_headers)
        assert len(sent) == 1
        to, _subject, _body, reply_to = sent[0]
        assert to == ADMIN_INBOX
        assert reply_to == "emp@example.com"

    def test_admin_status_change_emails_the_requester(
        self, client, employee_headers, admin_headers, sent
    ):
        ticket = _create(client, employee_headers)
        sent.clear()
        response = client.patch(
            f"/tickets/{ticket['id']}/status",
            json={"status": "Resolved"},
            headers=admin_headers,
        )
        assert response.status_code == 200
        assert [call[0] for call in sent] == ["emp@example.com"]

    def test_failing_mail_server_does_not_break_ticket_creation(
        self, client, employee_headers, admin_inbox, monkeypatch
    ):
        # The "never raise" promise lives inside the real send_email, not in
        # ticket_service. So we keep the real send_email and make the SMTP
        # connection itself fail.
        monkeypatch.setenv("SMTP_HOST", "smtp.invalid")
        get_settings.cache_clear()

        def boom(*args, **kwargs):
            raise smtplib.SMTPException("mail server down")

        monkeypatch.setattr(smtplib, "SMTP", boom)

        response = client.post(
            "/tickets",
            json={"subject": "s", "description": "d"},
            headers=employee_headers,
        )
        assert response.status_code == 201
        assert response.json()["requester_email"] == "emp@example.com"


class TestChatShape:
    """Requirement 10.6."""

    def test_reply_keeps_conversation_response_shape(
        self, client, employee_headers, monkeypatch
    ):
        monkeypatch.setattr(conversation_service, "run_agent", lambda history: "hi")
        conv = client.post("/conversations", headers=employee_headers).json()
        response = client.post(
            f"/conversations/{conv['id']}/messages",
            json={"content": "my wifi is down"},
            headers=employee_headers,
        )
        assert response.status_code == 200
        body = response.json()
        for key in ("id", "employee_id", "status", "messages", "created_at", "updated_at"):
            assert key in body
        assert body["messages"][-1]["content"] == "hi"
        assert body["messages"][-1]["role"] == "assistant"


class TestCors:
    """Requirement 10.7."""

    def _preflight(self, client, origin):
        return client.options(
            "/tickets",
            headers={
                "Origin": origin,
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization",
            },
        )

    def test_configured_origin_may_send_authorization_header(self, client):
        origin = get_settings().cors_origins_list[0]
        response = self._preflight(client, origin)
        assert response.status_code == 200
        assert response.headers["access-control-allow-origin"] == origin
        assert "authorization" in response.headers[
            "access-control-allow-headers"
        ].lower()

    def test_unknown_origin_is_not_allowed(self, client):
        response = self._preflight(client, "https://evil.invalid")
        assert "access-control-allow-origin" not in response.headers
