"""Unit tests for the register and login schemas (boundary examples).

Validates: Requirements 1.2, 1.3, 1.4, 1.6, 1.10, 3.5

These tests need no database: they only build the Pydantic models.
"""

import pytest
from pydantic import ValidationError

from app.schemas.auth import LoginRequest, RegisterRequest

GOOD_EMAIL = "user@example.com"
GOOD_PASSWORD = "abcd1234"


def make_email(total_length: int) -> str:
    """Build a syntactically valid email of exactly `total_length` characters.

    Rules respected: local part <= 64 chars, each domain label <= 63 chars,
    domain <= 253 chars. Layout: 64-char local + "@" + labels joined by dots.
    """
    local = "a" * 64
    domain_length = total_length - len(local) - 1
    # Three labels need two dots, so the label letters total domain_length - 2.
    letters = domain_length - 2
    first = min(63, letters - 2)
    second = min(63, letters - first - 1)
    third = letters - first - second
    domain = ".".join(["b" * first, "c" * second, "d" * third])
    email = f"{local}@{domain}"
    assert len(email) == total_length
    return email


def register(**overrides):
    data = {"name": "Alice", "email": GOOD_EMAIL, "password": GOOD_PASSWORD}
    data.update(overrides)
    return RegisterRequest(**data)


# ---------- name ----------


@pytest.mark.parametrize("name", ["", " ", "   \t\n "])
def test_blank_or_whitespace_name_rejected(name):
    with pytest.raises(ValidationError):
        register(name=name)


@pytest.mark.parametrize("length", [1, 100])
def test_name_within_bounds_accepted(length):
    assert len(register(name="n" * length).name) == length


def test_name_101_chars_rejected():
    with pytest.raises(ValidationError):
        register(name="n" * 101)


def test_name_is_stripped_before_length_check():
    assert register(name="  Alice  ").name == "Alice"
    # 100 letters plus surrounding spaces is still valid after stripping.
    assert len(register(name=" " + "n" * 100 + " ").name) == 100


def test_unicode_name_accepted():
    assert register(name="Zoë 李雷").name == "Zoë 李雷"


# ---------- email ----------


@pytest.mark.parametrize("email", ["", "plain", "no-at.example.com", "a@", "@b.com", "a b@c.com"])
def test_invalid_email_rejected_on_register(email):
    with pytest.raises(ValidationError):
        register(email=email)


def test_email_254_chars_accepted():
    # Achievable with EmailStr: 64-char local part + 189-char domain of 3 labels.
    email = make_email(254)
    assert len(email) == 254
    assert len(register(email=email).email) == 254


def test_email_255_chars_rejected():
    with pytest.raises(ValidationError):
        register(email=make_email(255))


# ---------- password ----------


@pytest.mark.parametrize("length", [8, 128])
def test_password_length_bounds_accepted(length):
    password = "a" * (length - 1) + "1"
    assert register(password=password).password == password


@pytest.mark.parametrize("length", [7, 129])
def test_password_length_out_of_bounds_rejected(length):
    with pytest.raises(ValidationError):
        register(password="a" * (length - 1) + "1")


def test_password_letters_only_rejected():
    with pytest.raises(ValidationError):
        register(password="abcdefgh")


def test_password_digits_only_rejected():
    with pytest.raises(ValidationError):
        register(password="12345678")


def test_password_is_not_stripped():
    assert register(password=" abcd123 ").password == " abcd123 "


def test_unicode_password_with_letter_and_digit_accepted():
    assert register(password="пароль12").password == "пароль12"


def test_password_length_counts_characters_not_bytes():
    # 8 characters but more than 8 bytes in UTF-8.
    assert register(password="éééééée1").password == "éééééée1"


# ---------- role is dropped ----------


def test_supplied_role_is_dropped():
    model = register(role="admin")
    assert not hasattr(model, "role")
    assert "role" not in model.model_dump()


# ---------- login ----------


@pytest.mark.parametrize("email", ["", "   ", "\t\n"])
def test_login_blank_email_rejected(email):
    with pytest.raises(ValidationError):
        LoginRequest(email=email, password=GOOD_PASSWORD)


@pytest.mark.parametrize("password", ["", "   ", "\t\n"])
def test_login_blank_password_rejected(password):
    with pytest.raises(ValidationError):
        LoginRequest(email=GOOD_EMAIL, password=password)


def test_login_malformed_email_accepted():
    # Falls through to a generic 401 later instead of a revealing 422.
    assert LoginRequest(email="not-an-email", password="x").email == "not-an-email"


def test_login_password_returned_unstripped():
    assert LoginRequest(email=GOOD_EMAIL, password=" pw ").password == " pw "
