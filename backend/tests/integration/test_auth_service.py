"""Service-level tests for app/services/auth_service.py.

These run against mongomock (an in-memory fake MongoDB provided by conftest.py),
so they exercise the real service + repository code with no network.

Requirements covered: 1.1, 1.5, 1.7, 2.1-2.5, 3.1, 3.2, 3.4, 3.9.
"""

import logging
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

from app.core.config import Settings, get_settings
from app.core.security import TokenConfigurationError
from app.models.user import User, UserRole
from app.repositories import user_repository
from app.schemas.auth import RegisterRequest
from app.services import auth_service
from app.services.auth_service import (
    AuthenticationError,
    EmailAlreadyRegisteredError,
    InvalidCredentialsError,
)

PASSWORD = "S3cretPassw0rd"
ADMIN_PASSWORD = "Adm1nS3cretValue"


@pytest.fixture(autouse=True)
def users_indexes(mongo_db):
    """Create the unique email index on the fresh fake database."""
    user_repository.ensure_indexes()


def make_settings(**overrides) -> Settings:
    """Build explicit Settings, ignoring the real backend/.env file."""
    return Settings(_env_file=None, **overrides)


def stored_documents(mongo_db) -> list[dict]:
    return list(mongo_db[user_repository.COLLECTION_NAME].find({}))


# --- Registration -----------------------------------------------------------


def test_register_normalizes_and_assigns_employee_role(mongo_db):
    # Name trimming is the schema's job; the route passes the validated values
    # to the service, so we do the same here.
    request = RegisterRequest(name="  Ann Lee  ", email="Ann.Lee@Example.COM", password=PASSWORD)
    user = auth_service.register_employee(request.name, request.email, request.password)

    assert user.role == UserRole.EMPLOYEE
    assert user.email == "ann.lee@example.com"
    assert user.name == "Ann Lee"
    assert user.id is not None
    assert user.created_at.tzinfo is not None
    assert user.created_at.utcoffset() == timedelta(0)
    # Created "just now"
    assert abs(datetime.now(timezone.utc) - user.created_at) < timedelta(minutes=1)

    docs = stored_documents(mongo_db)
    assert len(docs) == 1
    assert docs[0]["role"] == "employee"
    assert docs[0]["email"] == "ann.lee@example.com"


def test_register_stores_only_a_hash(mongo_db):
    auth_service.register_employee("Ann", "ann@example.com", PASSWORD)

    doc = stored_documents(mongo_db)[0]
    assert doc["password_hash"] != PASSWORD
    assert PASSWORD not in doc["password_hash"]
    assert doc["password_hash"].startswith("$argon2")
    # The plain password must not be stored under any field.
    assert PASSWORD not in [str(v) for v in doc.values()]


def test_register_duplicate_email_in_different_case_is_rejected(mongo_db):
    auth_service.register_employee("Ann", "ann@example.com", PASSWORD)

    with pytest.raises(EmailAlreadyRegisteredError):
        auth_service.register_employee("Other", "ANN@Example.com", PASSWORD)

    assert len(stored_documents(mongo_db)) == 1


# --- Login ------------------------------------------------------------------


def test_login_succeeds_with_mixed_case_email():
    registered = auth_service.register_employee("Ann", "ann@example.com", PASSWORD)

    result = auth_service.login("  ANN@Example.com ", PASSWORD)

    assert result.user.id == registered.id
    assert result.access_token


def test_login_unknown_email_and_wrong_password_raise_same_error():
    auth_service.register_employee("Ann", "ann@example.com", PASSWORD)

    with pytest.raises(InvalidCredentialsError) as unknown:
        auth_service.login("nobody@example.com", PASSWORD)
    with pytest.raises(InvalidCredentialsError) as wrong:
        auth_service.login("ann@example.com", "WrongPassw0rd")

    assert type(unknown.value) is type(wrong.value)
    assert str(unknown.value) == str(wrong.value)


def test_login_with_blank_jwt_secret_raises_token_configuration_error(monkeypatch):
    auth_service.register_employee("Ann", "ann@example.com", PASSWORD)

    monkeypatch.setenv("JWT_SECRET", "")
    get_settings.cache_clear()

    with pytest.raises(TokenConfigurationError):
        auth_service.login("ann@example.com", PASSWORD)


# --- get_user_from_token ----------------------------------------------------


def test_get_user_from_token_returns_the_user():
    registered = auth_service.register_employee("Ann", "ann@example.com", PASSWORD)
    token = auth_service.login("ann@example.com", PASSWORD).access_token

    user = auth_service.get_user_from_token(token)

    assert user.id == registered.id
    assert user.email == "ann@example.com"


def test_get_user_from_token_for_deleted_user_raises(mongo_db):
    registered = auth_service.register_employee("Ann", "ann@example.com", PASSWORD)
    token = auth_service.login("ann@example.com", PASSWORD).access_token
    mongo_db[user_repository.COLLECTION_NAME].delete_one({"_id": ObjectId(registered.id)})

    with pytest.raises(AuthenticationError):
        auth_service.get_user_from_token(token)


def test_get_user_from_token_rejects_garbage():
    with pytest.raises(AuthenticationError):
        auth_service.get_user_from_token("not-a-token")


# --- Admin seeding ----------------------------------------------------------


def admin_settings(**overrides) -> Settings:
    values = {"admin_email": "Admin@Example.com", "admin_password": ADMIN_PASSWORD}
    values.update(overrides)
    return make_settings(**values)


def test_seed_admin_creates_admin_once(mongo_db):
    outcome = auth_service.seed_admin(admin_settings())

    assert outcome == "created"
    docs = stored_documents(mongo_db)
    assert len(docs) == 1
    assert docs[0]["role"] == "admin"
    assert docs[0]["email"] == "admin@example.com"
    assert docs[0]["password_hash"] != ADMIN_PASSWORD
    # The seeded admin can sign in.
    assert auth_service.login("admin@example.com", ADMIN_PASSWORD).user.role == UserRole.ADMIN


def test_seed_admin_second_run_leaves_one_user(mongo_db):
    auth_service.seed_admin(admin_settings())
    outcome = auth_service.seed_admin(admin_settings())

    assert outcome == "exists"
    assert len(stored_documents(mongo_db)) == 1


@pytest.mark.parametrize("role", [UserRole.EMPLOYEE, UserRole.ADMIN])
def test_seed_admin_leaves_existing_user_unchanged(mongo_db, role):
    user_repository.create(
        User(name="Existing", email="admin@example.com", password_hash="old-hash", role=role)
    )
    before = stored_documents(mongo_db)

    outcome = auth_service.seed_admin(admin_settings(admin_name="New Name"))

    assert outcome == "exists"
    assert stored_documents(mongo_db) == before


@pytest.mark.parametrize(
    "overrides",
    [
        {"admin_email": ""},
        {"admin_email": "   "},
        {"admin_password": ""},
        {"admin_password": "   "},
    ],
)
def test_seed_admin_skips_with_one_warning_when_email_or_password_blank(
    mongo_db, caplog, overrides
):
    with caplog.at_level(logging.DEBUG):
        outcome = auth_service.seed_admin(admin_settings(**overrides))

    assert outcome == "skipped"
    assert stored_documents(mongo_db) == []
    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warnings) == 1


def test_seed_admin_default_name_is_admin(mongo_db):
    auth_service.seed_admin(admin_settings(admin_name=""))

    assert stored_documents(mongo_db)[0]["name"] == "Admin"


def test_seed_admin_uses_configured_name(mongo_db):
    auth_service.seed_admin(admin_settings(admin_name="  Root Person "))

    assert stored_documents(mongo_db)[0]["name"] == "Root Person"


def test_seed_admin_never_logs_the_password(mongo_db, caplog):
    with caplog.at_level(logging.DEBUG):
        auth_service.seed_admin(admin_settings())  # created
        auth_service.seed_admin(admin_settings())  # exists
        auth_service.seed_admin(admin_settings(admin_password=""))  # skipped
    user_repository.create(
        User(name="Emp", email="emp@example.com", password_hash="h", role=UserRole.EMPLOYEE)
    )
    with caplog.at_level(logging.DEBUG):
        # Existing non-admin triggers its own warning path.
        auth_service.seed_admin(admin_settings(admin_email="emp@example.com"))

    assert ADMIN_PASSWORD not in caplog.text
