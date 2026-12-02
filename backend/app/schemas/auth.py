"""Auth API schemas (register, login, and what we return about a user).

NEW CONCEPT: validator — a function Pydantic runs on a field after type
checking. If it raises ValueError, FastAPI answers with a 422 automatically.

Key design choices:
    - RegisterRequest has NO role field and ignores extras, so a client can
      never choose its own role (it is silently dropped).
    - LoginRequest uses a plain str email so a malformed email gets the same
      generic 401 as an unknown one, instead of a 422 that reveals format rules.
    - UserResponse has no password_hash, so it can never leak one.
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints, field_validator

from app.models.user import UserRole


class RegisterRequest(BaseModel):
    """What a visitor sends to create an account."""

    model_config = ConfigDict(extra="ignore")  # a supplied "role" is dropped

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    email: Annotated[EmailStr, Field(max_length=254)]
    password: str

    @field_validator("password")
    @classmethod
    def _check_password(cls, value: str) -> str:
        if not 8 <= len(value) <= 128:
            raise ValueError("Password must be 8 to 128 characters long.")
        if not any(c.isalpha() for c in value):
            raise ValueError("Password must contain at least one letter.")
        if not any(c.isdecimal() for c in value):
            raise ValueError("Password must contain at least one digit.")
        return value  # not stripped: spaces may be part of a password


class LoginRequest(BaseModel):
    """What a user sends to sign in. Deliberately lenient about email format."""

    email: str
    password: str

    @field_validator("email")
    @classmethod
    def _check_email(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Email must not be blank.")
        if len(value) > 254:
            raise ValueError("Email is too long.")
        return value

    @field_validator("password")
    @classmethod
    def _check_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Password must not be blank.")
        if len(value) > 128:
            raise ValueError("Password is too long.")
        return value  # checked for blankness, but returned unstripped


class UserResponse(BaseModel):
    """Safe public view of a user (no password hash)."""

    id: str
    name: str
    email: str
    role: UserRole


class LoginResponse(BaseModel):
    """Returned on successful login: the JWT plus the user."""

    access_token: str
    token_type: Literal["bearer"] = "bearer"
    user: UserResponse
