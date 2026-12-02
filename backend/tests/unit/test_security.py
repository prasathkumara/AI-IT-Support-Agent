"""Unit tests for app.core.security (password hashing and JWT tokens)."""

import base64
import json
from datetime import timedelta

import jwt
import pytest
from argon2 import PasswordHasher

from app.core import security
from app.core.security import (
    InvalidTokenError,
    TokenConfigurationError,
    create_access_token,
    decode_access_token,
    hash_password,
    verify_password,
)
from app.models.user import UserRole

SECRET = "test-secret-which-is-long-enough-for-hs256"
LIFETIME = timedelta(minutes=30)


@pytest.fixture(autouse=True)
def fast_hasher(monkeypatch):
    """Swap in a cheap Argon2 hasher so tests run in milliseconds."""
    monkeypatch.setattr(
        security,
        "_hasher",
        PasswordHasher(time_cost=1, memory_cost=8, parallelism=1),
    )


def _token(**overrides) -> str:
    args = dict(
        user_id="abc123",
        email="user@example.com",
        role=UserRole.EMPLOYEE,
        secret=SECRET,
        lifetime=LIFETIME,
    )
    args.update(overrides)
    return create_access_token(**args)


def _b64(data: dict) -> str:
    raw = json.dumps(data).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


# ---------- hashing ----------


def test_hash_round_trip_verifies():
    assert verify_password("S3cret-pass!", hash_password("S3cret-pass!")) is True


def test_hash_is_not_the_password():
    password = "S3cret-pass!"
    hashed = hash_password(password)
    assert hashed != password
    assert password not in hashed


def test_same_password_hashes_differently():
    # Random salt per hash.
    assert hash_password("same-password") != hash_password("same-password")


def test_wrong_password_is_false():
    hashed = hash_password("correct-horse")
    assert verify_password("wrong-horse", hashed) is False


def test_one_char_difference_is_false():
    hashed = hash_password("correct-horse")
    assert verify_password("correct-horsf", hashed) is False


@pytest.mark.parametrize("garbage", ["", "not-a-hash", "$argon2id$broken", "x" * 200])
def test_garbage_hash_returns_false_without_raising(garbage):
    assert verify_password("anything", garbage) is False


# ---------- token round trip ----------


def test_token_round_trip_claims():
    payload = decode_access_token(
        _token(role=UserRole.ADMIN), secret=SECRET
    )
    assert payload.user_id == "abc123"
    assert payload.email == "user@example.com"
    assert payload.role == UserRole.ADMIN


def test_token_exp_minus_iat_equals_lifetime():
    claims = jwt.decode(_token(), SECRET, algorithms=["HS256"])
    assert claims["exp"] - claims["iat"] == int(LIFETIME.total_seconds())


# ---------- token rejections ----------


def test_expired_token_rejected():
    token = _token(lifetime=timedelta(seconds=-10))
    with pytest.raises(InvalidTokenError):
        decode_access_token(token, secret=SECRET)


def test_tampered_payload_rejected():
    header, _payload, signature = _token().split(".")
    forged = _b64(
        {
            "sub": "abc123",
            "email": "user@example.com",
            "role": "admin",
            "iat": 0,
            "exp": 9999999999,
        }
    )
    with pytest.raises(InvalidTokenError):
        decode_access_token(f"{header}.{forged}.{signature}", secret=SECRET)


def test_tampered_signature_rejected():
    header, payload, signature = _token().split(".")
    # Change the first character (the last one may only hold padding bits).
    flipped = ("A" if signature[0] != "A" else "B") + signature[1:]
    with pytest.raises(InvalidTokenError):
        decode_access_token(f"{header}.{payload}.{flipped}", secret=SECRET)


def test_wrong_secret_rejected():
    with pytest.raises(InvalidTokenError):
        decode_access_token(_token(), secret="a-completely-different-secret-value")


def test_alg_none_rejected():
    header = _b64({"alg": "none", "typ": "JWT"})
    payload = _b64(
        {
            "sub": "abc123",
            "email": "user@example.com",
            "role": "admin",
            "exp": 9999999999,
        }
    )
    with pytest.raises(InvalidTokenError):
        decode_access_token(f"{header}.{payload}.", secret=SECRET)


@pytest.mark.parametrize("bad", ["not.a.jwt", "garbage", "a.b", ""])
def test_malformed_or_empty_token_rejected(bad):
    with pytest.raises(InvalidTokenError):
        decode_access_token(bad, secret=SECRET)


@pytest.mark.parametrize("blank", ["", "   "])
def test_blank_secret_on_create_raises_configuration_error(blank):
    with pytest.raises(TokenConfigurationError):
        _token(secret=blank)
