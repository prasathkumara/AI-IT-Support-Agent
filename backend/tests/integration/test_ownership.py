"""Integration tests for ownership rules (Part B: tickets and conversations).

NEW CONCEPT: ownership
    A role guard asks "what KIND of user are you?". Ownership asks "is this
    YOURS?". The server takes identity from the signed token, never from the
    request body or query string, so a user cannot pretend to be someone else.
    Someone else's record must look exactly like a missing one (same 404), so
    ids cannot be probed.
"""

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

from app.core import security
from app.main import app
from app.models.user import User, UserRole
from app.repositories import user_repository
from app.services import conversation_service, ticket_service

PASSWORD = "Sup3rSecret99"


@pytest.fixture
def client(mongo_db):
    user_repository.ensure_indexes()
    return TestClient(app)


def _login_token(client, email) -> str:
    return client.post(
        "/auth/login", json={"email": email, "password": PASSWORD}
    ).json()["access_token"]


def _register(client, name, email) -> dict:
    client.post(
        "/auth/register",
        json={"name": name, "email": email, "password": PASSWORD},
    )
    return {"Authorization": f"Bearer {_login_token(client, email)}"}


def _make_admin(client, name, email) -> dict:
    user_repository.create(
        User(
            name=name,
            email=email,
            password_hash=security.hash_password(PASSWORD),
            role=UserRole.ADMIN,
        )
    )
    return {"Authorization": f"Bearer {_login_token(client, email)}"}


@pytest.fixture
def employee_headers(client):
    return _register(client, "Emp", "emp@example.com")


@pytest.fixture
def other_headers(client):
    return _register(client, "Other", "other@example.com")


@pytest.fixture
def admin_headers(client):
    return _make_admin(client, "Adm", "adm@example.com")


@pytest.fixture
def agent_calls(monkeypatch):
    """Stub email and the AI; record every AI call so tests can assert on it."""
    calls: list = []
    monkeypatch.setattr(ticket_service, "send_email", lambda *a, **k: None)

    def fake_run_agent(history):
        calls.append(history)
        return "stub reply"

    monkeypatch.setattr(conversation_service, "run_agent", fake_run_agent)
    return calls


def _new_ticket(client, headers, **extra) -> dict:
    body = {"subject": "s", "description": "d", **extra}
    response = client.post("/tickets", json=body, headers=headers)
    assert response.status_code == 201
    return response.json()


class TestTicketOwnership:
    def test_creation_takes_requester_from_token_not_body(
        self, client, employee_headers, agent_calls
    ):
        ticket = _new_ticket(
            client,
            employee_headers,
            requester_name="Mallory",
            requester_email="victim@example.com",
        )
        assert ticket["requester_name"] == "Emp"
        assert ticket["requester_email"] == "emp@example.com"

    def test_list_returns_only_callers_tickets_and_ignores_employee_id(
        self, client, employee_headers, other_headers, agent_calls
    ):
        mine = _new_ticket(client, employee_headers)
        theirs = _new_ticket(client, other_headers)

        for path in ("/tickets", "/tickets?employee_id=other@example.com"):
            response = client.get(path, headers=employee_headers)
            assert response.status_code == 200
            assert [t["id"] for t in response.json()] == [mine["id"]]
        assert theirs["id"] != mine["id"]

    def test_other_users_ticket_and_missing_ticket_have_identical_404(
        self, client, employee_headers, other_headers, agent_calls
    ):
        theirs = _new_ticket(client, other_headers)
        other = client.get(f"/tickets/{theirs['id']}", headers=employee_headers)
        missing = client.get("/tickets/TICKET-99999", headers=employee_headers)
        assert other.status_code == missing.status_code == 404
        assert other.json() == missing.json()

    def test_admin_reads_any_ticket_but_list_is_only_their_own(
        self, client, employee_headers, admin_headers, agent_calls
    ):
        emp_ticket = _new_ticket(client, employee_headers)
        admin_ticket = _new_ticket(client, admin_headers)

        r = client.get(f"/tickets/{emp_ticket['id']}", headers=admin_headers)
        assert r.status_code == 200
        assert r.json()["requester_email"] == "emp@example.com"

        listed = client.get("/tickets", headers=admin_headers).json()
        assert [t["id"] for t in listed] == [admin_ticket["id"]]

    def test_assign_records_calling_admin_and_ignores_body(
        self, client, employee_headers, admin_headers, agent_calls
    ):
        ticket = _new_ticket(client, employee_headers)
        response = client.patch(
            f"/tickets/{ticket['id']}/assign",
            json={"assignee_name": "Mallory", "assignee_email": "m@example.com"},
            headers=admin_headers,
        )
        assert response.status_code == 200
        body = response.json()
        assert body["assignee_name"] == "Adm"
        assert body["assignee_email"] == "adm@example.com"

    def test_resolve_records_calling_admin_and_ignores_body(
        self, client, employee_headers, admin_headers, agent_calls
    ):
        ticket = _new_ticket(client, employee_headers)
        response = client.patch(
            f"/tickets/{ticket['id']}/resolve",
            json={"assignee_name": "Mallory", "assignee_email": "m@example.com"},
            headers=admin_headers,
        )
        assert response.status_code == 200
        body = response.json()
        assert body["status"] == "Resolved"
        assert body["assignee_name"] == "Adm"
        assert body["assignee_email"] == "adm@example.com"


class TestConversationOwnership:
    def test_create_takes_owner_from_token(
        self, client, employee_headers, agent_calls
    ):
        response = client.post("/conversations", headers=employee_headers)
        assert response.status_code == 201
        assert response.json()["employee_id"] == "emp@example.com"

    def test_list_returns_only_callers_conversations(
        self, client, employee_headers, other_headers, agent_calls
    ):
        mine = client.post("/conversations", headers=employee_headers).json()
        client.post("/conversations", headers=other_headers)

        listed = client.get("/conversations", headers=employee_headers).json()
        assert [c["id"] for c in listed] == [mine["id"]]

    @pytest.mark.parametrize("viewer", ["employee", "admin"])
    def test_other_users_conversation_is_same_404_as_missing(
        self,
        client,
        mongo_db,
        employee_headers,
        other_headers,
        admin_headers,
        agent_calls,
        viewer,
    ):
        headers = employee_headers if viewer == "employee" else admin_headers
        theirs = client.post("/conversations", headers=other_headers).json()
        cid = theirs["id"]
        missing_id = str(ObjectId())

        # Reading: same status and body as a missing id.
        other = client.get(f"/conversations/{cid}", headers=headers)
        missing = client.get(f"/conversations/{missing_id}", headers=headers)
        assert other.status_code == missing.status_code == 404
        assert other.json() == missing.json()

        # Posting a message: same 404, nothing saved, AI never called.
        post_other = client.post(
            f"/conversations/{cid}/messages", json={"content": "hi"}, headers=headers
        )
        post_missing = client.post(
            f"/conversations/{missing_id}/messages",
            json={"content": "hi"},
            headers=headers,
        )
        assert post_other.status_code == post_missing.status_code == 404
        assert post_other.json() == post_missing.json()
        assert agent_calls == []

        stored = mongo_db["conversations"].find_one({"_id": ObjectId(cid)})
        assert stored["messages"] == []

    def test_owner_message_is_saved_and_ai_is_called(
        self, client, mongo_db, employee_headers, agent_calls
    ):
        """Sanity check so the 'AI not called' assertions above are meaningful."""
        cid = client.post("/conversations", headers=employee_headers).json()["id"]
        r = client.post(
            f"/conversations/{cid}/messages",
            json={"content": "hi"},
            headers=employee_headers,
        )
        assert r.status_code == 200
        assert len(agent_calls) == 1
        stored = mongo_db["conversations"].find_one({"_id": ObjectId(cid)})
        assert len(stored["messages"]) == 2
