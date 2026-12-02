"""Security helpers: password hashing and JWT access tokens.

Pure functions only. No FastAPI, no database, so they are easy to test.

NEW CONCEPT: Password hashing.
    We never store a password. We store a one-way "hash" of it. At login we
    hash the typed password again and compare. Argon2id is a deliberately slow
    hash, so guessing passwords from a stolen database is expensive. The random
    salt is stored inside the hash string itself.

NEW CONCEPT: JWT claims.
    A JWT payload is a set of named values ("claims"): sub (subject = user id),
    iat (issued at), exp (expires at). PyJWT checks `exp` for us when decoding.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.models.user import UserRole

ALGORITHM = "HS256"

# Module-level so tests can replace it with a cheap hasher, e.g.
# PasswordHasher(time_cost=1, memory_cost=8).
_hasher = PasswordHasher()


class InvalidTokenError(Exception):
    """Token is expired, tampered, malformed, or signed with another secret."""


class TokenConfigurationError(Exception):
    """JWT_SECRET is empty, so no token can be issued."""


@dataclass(frozen=True)
class TokenPayload:
    user_id: str
    email: str
    role: UserRole


def hash_password(plain: str) -> str:
    """Return an Argon2id hash string (salt included)."""
    return _hasher.hash(plain)


def verify_password(plain: str, password_hash: str) -> bool:
    """True only if `plain` matches. Returns False on mismatch or bad hash."""
    try:
        return _hasher.verify(password_hash, plain)
    except (VerificationError, InvalidHashError):
        # VerifyMismatchError is a subclass of VerificationError.
        return False
    except Exception:
        # Contract: never raise (e.g. wrong types or an odd hash value).
        return False


def create_access_token(
    *, user_id: str, email: str, role: UserRole, secret: str, lifetime: timedelta
) -> str:
    """Sign {sub, email, role, iat, exp} with HS256."""
    if not secret or not secret.strip():
        raise TokenConfigurationError("JWT secret is not configured.")
    now = datetime.now(timezone.utc)
    claims = {
        "sub": user_id,
        "email": email,
        "role": UserRole(role).value,
        "iat": now,
        "exp": now + lifetime,
    }
    return jwt.encode(claims, secret, algorithm=ALGORITHM)


def decode_access_token(token: str, *, secret: str) -> TokenPayload:
    """Verify signature and expiry. Every failure raises InvalidTokenError
    with the same message, so callers cannot tell which check failed."""
    if not secret or not secret.strip():
        raise TokenConfigurationError("JWT secret is not configured.")
    try:
        claims = jwt.decode(
            token,
            secret,
            algorithms=[ALGORITHM],  # pinned: never trust the token's own header
            options={"require": ["exp", "sub"]},
        )
        return TokenPayload(
            user_id=str(claims["sub"]),
            email=str(claims["email"]),
            role=UserRole(claims["role"]),
        )
    except Exception:
        raise InvalidTokenError("Invalid token.") from None
