"""Integration tests for /auth/register, /auth/login, /auth/me and the guards.

These tests call the real FastAPI app through TestClient, so the route, the
dependency (guard), the service and the repository all run together. Only the
database (mongomock), the password hasher (cheap) and the JWT secret are fake;
see conftest.py.

NEW CONCEPT: TestClient without `with`.
    `with TestClient(app)` would run the app's lifespan (startup), which opens
    the REAL MongoDB. Using `TestClient(app)` directly skips lifespan, so the
    mongomock database from conftest.py is used instead.
"""

import logging
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from pymongo.errors import PyMongoError

from app.core import security
from app.core.config import get_settings
from app.main import app
from app.models.user import UserRole
from app.repositories import user_repository

from tests.conftest import TEST_JWT_SECRET

PASSWORD = "Sup3rSecret99"
UNAUTHORIZED_BODY = {"detail": "Not authenticated"}


@pytest.fixture
def client(mongo_db):
    """A client that does not run lifespan; indexes are created by hand."""
    user_repository.ensure_indexes()
    return TestClient(app)


def _register(client, email="ann@example.com", name="Ann", password=PASSWORD, **extra):
    return client.post(
        "/auth/register",
        json={"name": name, "email": email, "password": password, **extra},
    )


def _login(client, email="ann@example.com", password=PASSWORD):
    return client.post("/auth/login", json={"email": email, "password": password})


def _token(client, email="ann@example.com") -> str:
    _register(client, email=email)
    return _login(client, email=email).json()["access_token"]


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _raise_db_error(*args, **kwargs):
    raise PyMongoError("boom")


# --------------------------------------------------------------- register ---


class TestRegister:
    def test_201_body_has_exactly_public_fields(self, client):
        response = _register(client)
        assert response.status_code == 201
        body = response.json()
        assert set(body) == {"id", "name", "email", "role"}
        assert body["role"] == "employee"
        assert body["email"] == "ann@example.com"

    @pytest.mark.parametrize("second", ["ann@example.com", "ANN@Example.COM"])
    def test_409_on_duplicate_any_casing(self, client, second):
        assert _register(client).status_code == 201
        response = _register(client, email=second)
        assert response.status_code == 409
        assert response.json() == {"detail": "This email is already registered."}

    def test_422_names_each_bad_field_and_hides_password(self, client):
        bad_password = "zq7"  # too short; unlikely to appear in an error message
        response = client.post(
            "/auth/register",
            json={"name": "  ", "email": "not-an-email", "password": bad_password},
        )
        assert response.status_code == 422
        fields = {error["loc"][-1] for error in response.json()["detail"]}
        assert {"name", "email", "password"} <= fields
        assert bad_password not in response.text

    def test_422_for_weak_password_does_not_echo_it(self, client):
        weak = "onlyletterspassword"
        response = _register(client, password=weak)
        assert response.status_code == 422
        assert weak not in response.text

    def test_role_in_body_is_ignored(self, client):
        response = _register(client, role="admin")
        assert response.status_code == 201
        assert response.json()["role"] == "employee"
        stored = user_repository.find_by_email("ann@example.com")
        assert stored.role == UserRole.EMPLOYEE

    def test_database_error_gives_503_and_creates_no_user(
        self, client, mongo_db, monkeypatch
    ):
        monkeypatch.setattr(user_repository, "create", _raise_db_error)
        response = _register(client)
        assert response.status_code == 503
        assert mongo_db["users"].count_documents({}) == 0


# ------------------------------------------------------------------ login ---


class TestLogin:
    def test_200_shape(self, client):
        _register(client)
        response = _login(client)
        assert response.status_code == 200
        body = response.json()
        assert {"access_token", "user"} <= set(body)
        assert isinstance(body["access_token"], str) and body["access_token"]
        assert set(body["user"]) == {"id", "name", "email", "role"}
        assert body["user"]["email"] == "ann@example.com"

    def test_401_identical_for_unknown_email_and_wrong_password(self, client):
        _register(client)
        unknown = _login(client, email="nobody@example.com")
        wrong = _login(client, password="Wr0ngPassword1")
        assert unknown.status_code == wrong.status_code == 401
        assert unknown.json() == wrong.json()
        assert unknown.json() == {"detail": "Invalid email or password"}

    @pytest.mark.parametrize(
        "payload",
        [
            {"email": "", "password": PASSWORD},
            {"email": "ann@example.com", "password": ""},
            {"email": "   ", "password": "   "},
        ],
    )
    def test_422_for_blank_fields(self, client, payload):
        response = client.post("/auth/login", json=payload)
        assert response.status_code == 422

    def test_500_with_blank_secret(self, client, monkeypatch):
        _register(client)
        monkeypatch.setenv("JWT_SECRET", "")
        get_settings.cache_clear()
        response = _login(client)
        assert response.status_code == 500

    def test_503_on_database_error(self, client, monkeypatch):
        monkeypatch.setattr(user_repository, "find_by_email", _raise_db_error)
        response = _login(client)
        # Only the status code: the 503 message currently reuses the
        # registration wording.
        assert response.status_code == 503


# --------------------------------------------------------------------- me ---


class TestMe:
    def test_200_with_valid_token(self, client):
        token = _token(client)
        response = client.get("/auth/me", headers=_bearer(token))
        assert response.status_code == 200
        assert set(response.json()) == {"id", "name", "email", "role"}
        assert response.json()["email"] == "ann@example.com"

    def _assert_uniform_401(self, response):
        assert response.status_code == 401
        assert response.headers["WWW-Authenticate"] == "Bearer"
        assert response.json() == UNAUTHORIZED_BODY

    def test_401_no_header(self, client):
        self._assert_uniform_401(client.get("/auth/me"))

    def test_401_basic_scheme(self, client):
        token = _token(client)
        response = client.get("/auth/me", headers={"Authorization": f"Basic {token}"})
        self._assert_uniform_401(response)

    @pytest.mark.parametrize("header", ["Bearer ", "Bearer    "])
    def test_401_empty_token(self, client, header):
        response = client.get("/auth/me", headers={"Authorization": header})
        self._assert_uniform_401(response)

    def test_401_tampered_token(self, client):
        token = _token(client)
        # Flip a character in the middle of the signature part.
        head, sig = token.rsplit(".", 1)
        flipped = "A" if sig[5] != "A" else "B"
        tampered = f"{head}.{sig[:5]}{flipped}{sig[6:]}"
        self._assert_uniform_401(client.get("/auth/me", headers=_bearer(tampered)))

    def test_401_expired_token(self, client):
        _register(client)
        user = user_repository.find_by_email("ann@example.com")
        expired = security.create_access_token(
            user_id=user.id,
            email=user.email,
            role=user.role,
            secret=TEST_JWT_SECRET,
            lifetime=timedelta(minutes=-5),
        )
        self._assert_uniform_401(client.get("/auth/me", headers=_bearer(expired)))

    def test_401_deleted_user(self, client, mongo_db):
        token = _token(client)
        mongo_db["users"].delete_many({})
        self._assert_uniform_401(client.get("/auth/me", headers=_bearer(token)))

    def test_503_on_database_error(self, client, monkeypatch):
        token = _token(client)
        monkeypatch.setattr(user_repository, "get_by_id", _raise_db_error)
        response = client.get("/auth/me", headers=_bearer(token))
        assert response.status_code == 503

    def test_role_change_in_database_applies_on_next_request(self, client, mongo_db):
        token = _token(client)
        assert client.get("/auth/me", headers=_bearer(token)).json()["role"] == "employee"
        mongo_db["users"].update_one(
            {"email": "ann@example.com"}, {"$set": {"role": "admin"}}
        )
        # Same token, no new login: the role is read from the database.
        assert client.get("/auth/me", headers=_bearer(token)).json()["role"] == "admin"


# ------------------------------------------------------- health / secrets ---


def test_health_works_without_token(client):
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


def test_responses_and_logs_never_contain_password_or_hash(client, caplog):
    caplog.set_level(logging.DEBUG)
    responses = [
        _register(client),
        _register(client),  # 409
        _login(client),
        _login(client, password="Wr0ngPassword1"),  # 401
        client.post("/auth/register", json={"name": "", "email": "x", "password": PASSWORD[:4]}),
    ]
    token = _login(client).json()["access_token"]
    responses.append(client.get("/auth/me", headers=_bearer(token)))

    stored_hash = user_repository.find_by_email("ann@example.com").password_hash
    assert stored_hash.startswith("$argon2")

    for response in responses:
        assert PASSWORD not in response.text
        assert stored_hash not in response.text
        assert "password_hash" not in response.text
    assert PASSWORD not in caplog.text
    assert "Wr0ngPassword1" not in caplog.text
    assert stored_hash not in caplog.text
