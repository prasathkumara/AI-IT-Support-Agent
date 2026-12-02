"""Auth service: register, login, token-to-user, and admin seeding.

Layering: route -> service -> repository. This file holds the business rules
and knows nothing about HTTP; routes translate our exceptions into status codes.

NEW CONCEPT: Timing equalizer.
    If login returned instantly for unknown emails but spent ~50 ms hashing for
    known ones, an attacker could measure the difference and learn which emails
    are registered. So for an unknown email we still verify the password against
    a throwaway "dummy" hash, making both paths take about the same time.
"""

import logging
from dataclasses import dataclass
from typing import Literal

from app.core import security
from app.core.config import Settings, get_settings
from app.models.user import User, UserRole
from app.repositories import user_repository
from app.repositories.user_repository import DuplicateEmailError

logger = logging.getLogger(__name__)

SeedOutcome = Literal["created", "exists", "skipped"]

_dummy_hash: str | None = None


class EmailAlreadyRegisteredError(Exception):
    """The email already belongs to an account."""


class InvalidCredentialsError(Exception):
    """Unknown email OR wrong password (deliberately indistinguishable)."""


class AuthenticationError(Exception):
    """Bad token, or the token's user no longer exists."""


@dataclass(frozen=True)
class LoginResult:
    user: User
    access_token: str


def normalize_email(email: str) -> str:
    """Trim whitespace and lowercase, so emails compare consistently."""
    return email.strip().lower()


def _get_dummy_hash() -> str:
    """Build the dummy hash on first use (hashing at import time would be slow)."""
    global _dummy_hash
    if _dummy_hash is None:
        _dummy_hash = security.hash_password("dummy-password-for-timing-only")
    return _dummy_hash


def register_employee(name: str, email: str, password: str) -> User:
    """Create an account. The role is ALWAYS employee, whatever the caller wants."""
    user = User(
        name=name,
        email=normalize_email(email),
        password_hash=security.hash_password(password),
        role=UserRole.EMPLOYEE,
    )
    try:
        return user_repository.create(user)
    except DuplicateEmailError as exc:
        raise EmailAlreadyRegisteredError(user.email) from exc


def login(email: str, password: str) -> LoginResult:
    """Check credentials and issue a token.

    Raises InvalidCredentialsError for unknown email and wrong password alike.
    TokenConfigurationError (blank JWT secret) is allowed to propagate.
    """
    user = user_repository.find_by_email(normalize_email(email))
    if user is None:
        security.verify_password(password, _get_dummy_hash())
        raise InvalidCredentialsError()
    if not security.verify_password(password, user.password_hash):
        raise InvalidCredentialsError()

    settings = get_settings()
    token = security.create_access_token(
        user_id=user.id or "",
        email=user.email,
        role=user.role,
        secret=settings.jwt_secret.get_secret_value(),
        lifetime=settings.token_lifetime,
    )
    return LoginResult(user=user, access_token=token)


def get_user_from_token(token: str) -> User:
    """Return the user a token belongs to.

    Only the user id from the token is used; the role is read fresh from the
    database. Bad token and missing user raise the same AuthenticationError.
    """
    try:
        payload = security.decode_access_token(
            token, secret=get_settings().jwt_secret.get_secret_value()
        )
    except security.InvalidTokenError as exc:
        raise AuthenticationError() from exc
    user = user_repository.get_by_id(payload.user_id)
    if user is None:
        raise AuthenticationError()
    return user


def seed_admin(settings: Settings | None = None) -> SeedOutcome:
    """Create the admin from ADMIN_* settings at startup, if needed.

    Never modifies or promotes an existing user. Never logs the password.
    """
    settings = settings or get_settings()
    email = normalize_email(settings.admin_email)
    password = settings.admin_password.get_secret_value()

    if not email or not password.strip():
        logger.warning(
            "Admin seeding skipped: ADMIN_EMAIL and ADMIN_PASSWORD must both be set."
        )
        return "skipped"

    existing = user_repository.find_by_email(email)
    if existing is not None:
        if existing.role != UserRole.ADMIN:
            logger.warning(
                "The ADMIN_EMAIL account already exists but is not an admin; "
                "it was left unchanged."
            )
        return "exists"

    admin = User(
        name=settings.admin_display_name,
        email=email,
        password_hash=security.hash_password(password),
        role=UserRole.ADMIN,
    )
    try:
        user_repository.create(admin)
    except DuplicateEmailError:
        # Another process created it between our check and insert.
        return "exists"
    return "created"
