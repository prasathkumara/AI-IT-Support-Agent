"""Integration tests for role guards (Part A: admin-only routes, any-role routes).

NEW CONCEPT: spying with monkeypatch.
    To prove a guard blocks a request BEFORE the handler runs, we replace the
    service function the route calls with a fake that records calls. If an
    employee gets 403 and the fake was never called, the guard did its job.
"""

import pytest
from fastapi.testclient import TestClient

from app.core import security
from app.main import app
from app.models.user import User, UserRole
from app.repositories import user_repository
from app.schemas.knowledge import IngestionResultResponse
from app.services import conversation_service, knowledge_service, ticket_service

PASSWORD = "Sup3rSecret99"
BAD_TOKENS = [None, "not-a-jwt"]


@pytest.fixture
def client(mongo_db):
    user_repository.ensure_indexes()
    return TestClient(app)


def _login_token(client, email) -> str:
    return client.post(
        "/auth/login", json={"email": email, "password": PASSWORD}
    ).json()["access_token"]


@pytest.fixture
def employee_headers(client):
    client.post(
        "/auth/register",
        json={"name": "Emp", "email": "emp@example.com", "password": PASSWORD},
    )
    return {"Authorization": f"Bearer {_login_token(client, 'emp@example.com')}"}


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
    return {"Authorization": f"Bearer {_login_token(client, 'adm@example.com')}"}


@pytest.fixture
def spies(monkeypatch):
    """Replace every admin-only service function with a recording fake."""
    calls: list[str] = []

    def fake(name, result=None):
        def _f(*args, **kwargs):
            calls.append(name)
            return result

        return _f

    ingest = IngestionResultResponse(
        document_id="d1", title="t", status="completed", chunk_count=1
    )
    monkeypatch.setattr(ticket_service, "list_all_tickets", fake("list_all", []))
    monkeypatch.setattr(ticket_service, "assign_ticket", fake("assign"))
    monkeypatch.setattr(ticket_service, "resolve_ticket", fake("resolve"))
    monkeypatch.setattr(ticket_service, "set_status", fake("status"))
    monkeypatch.setattr(knowledge_service, "ingest_document", fake("ingest", ingest))
    monkeypatch.setattr(knowledge_service, "list_documents", fake("list_docs", []))
    monkeypatch.setattr(knowledge_service, "delete_document", fake("delete"))
    return calls


def _docx_upload(client, headers):
    return client.post(
        "/knowledge/upload",
        headers=headers,
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )


ADMIN_ROUTES = [
    ("GET", "/tickets/all", None),
    ("PATCH", "/tickets/TICKET-1/assign", None),
    ("PATCH", "/tickets/TICKET-1/resolve", None),
    ("PATCH", "/tickets/TICKET-1/status", {"status": "Closed"}),
    ("POST", "/knowledge", {"title": "t", "text": "body"}),
    ("GET", "/knowledge", None),
    ("DELETE", "/knowledge/abc", None),
]


def _call(client, method, path, body, headers):
    return client.request(method, path, json=body, headers=headers)


class TestAdminOnlyRoutes:
    @pytest.mark.parametrize("method,path,body", ADMIN_ROUTES)
    def test_employee_gets_403_and_handler_does_not_run(
        self, client, employee_headers, spies, method, path, body
    ):
        assert _call(client, method, path, body, employee_headers).status_code == 403
        assert spies == []

    def test_employee_gets_403_on_knowledge_upload(
        self, client, employee_headers, spies
    ):
        assert _docx_upload(client, employee_headers).status_code == 403
        assert spies == []

    @pytest.mark.parametrize("method,path,body", ADMIN_ROUTES)
    def test_admin_reaches_handler(
        self, client, admin_headers, spies, method, path, body
    ):
        response = _call(client, method, path, body, admin_headers)
        assert response.status_code not in (401, 403)
        assert len(spies) == 1  # the handler ran and called its service once

    def test_admin_reaches_knowledge_upload_handler(self, client, admin_headers, spies):
        # A .txt file is rejected by the handler itself (400), proving it ran.
        assert _docx_upload(client, admin_headers).status_code == 400

    @pytest.mark.parametrize("method,path,body", ADMIN_ROUTES)
    @pytest.mark.parametrize("token", BAD_TOKENS)
    def test_missing_or_bad_token_gets_401(
        self, client, spies, method, path, body, token
    ):
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        assert _call(client, method, path, body, headers).status_code == 401
        assert spies == []

    def test_upload_without_token_gets_401(self, client, spies):
        assert _docx_upload(client, {}).status_code == 401
        assert spies == []

    def test_employee_403_leaves_data_unchanged(self, client, employee_headers):
        created = client.post(
            "/tickets",
            json={"subject": "s", "description": "d"},
            headers=employee_headers,
        )
        assert created.status_code == 201
        ticket_id = created.json()["id"]
        before = client.get(f"/tickets/{ticket_id}", headers=employee_headers).json()
        for action in ("assign", "resolve"):
            r = client.patch(f"/tickets/{ticket_id}/{action}", headers=employee_headers)
            assert r.status_code == 403
        r = client.patch(
            f"/tickets/{ticket_id}/status",
            json={"status": "Closed"},
            headers=employee_headers,
        )
        assert r.status_code == 403
        after = client.get(f"/tickets/{ticket_id}", headers=employee_headers).json()
        assert after == before


@pytest.fixture
def stubbed_externals(monkeypatch):
    """Nothing external may run: no emails, no AI call."""
    monkeypatch.setattr(ticket_service, "send_email", lambda *a, **k: None)
    monkeypatch.setattr(
        conversation_service, "run_agent", lambda history: "stub reply"
    )


@pytest.fixture(params=["employee", "admin"])
def any_role_headers(request, employee_headers, admin_headers):
    return employee_headers if request.param == "employee" else admin_headers


class TestAnyRoleRoutes:
    def test_ticket_routes(self, client, any_role_headers, stubbed_externals):
        created = client.post(
            "/tickets",
            json={"subject": "s", "description": "d"},
            headers=any_role_headers,
        )
        assert created.status_code == 201
        assert client.get("/tickets", headers=any_role_headers).status_code == 200
        r = client.get(f"/tickets/{created.json()['id']}", headers=any_role_headers)
        assert r.status_code == 200

    def test_conversation_routes(self, client, any_role_headers, stubbed_externals):
        created = client.post("/conversations", headers=any_role_headers)
        assert created.status_code == 201
        cid = created.json()["id"]
        assert client.get("/conversations", headers=any_role_headers).status_code == 200
        assert (
            client.get(f"/conversations/{cid}", headers=any_role_headers).status_code
            == 200
        )
        r = client.post(
            f"/conversations/{cid}/messages",
            json={"content": "hi"},
            headers=any_role_headers,
        )
        assert r.status_code == 200

    def test_other_users_ticket_is_404_for_employee(
        self, client, employee_headers, admin_headers, stubbed_externals
    ):
        created = client.post(
            "/tickets", json={"subject": "s", "description": "d"}, headers=admin_headers
        )
        r = client.get(f"/tickets/{created.json()['id']}", headers=employee_headers)
        assert r.status_code == 404


PUBLIC = {
    ("GET", "/health"),
    ("GET", "/health/db"),
    ("POST", "/auth/register"),
    ("POST", "/auth/login"),
}


class TestEveryRouteIsGuarded:
    def test_all_non_public_routes_reject_missing_token(self, client):
        paths = app.openapi()["paths"]
        checked = 0
        for path, operations in paths.items():
            for method in operations:
                if method.upper() in ("PARAMETERS", "OPTIONS", "HEAD"):
                    continue
                if (method.upper(), path) in PUBLIC:
                    continue
                url = path.replace("{ticket_id}", "x").replace(
                    "{conversation_id}", "x"
                ).replace("{document_id}", "x")
                response = client.request(method.upper(), url)
                assert response.status_code == 401, f"{method.upper()} {path}"
                checked += 1
        assert checked >= 15  # tickets (7) + knowledge (4) + conversations (4) + me
