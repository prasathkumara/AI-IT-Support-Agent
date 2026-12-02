"""User domain model (authentication and role-based access).

NEW CONCEPT: role
    A *role* says what a signed-in person is allowed to do. We have two:
    employees (raise and view their own tickets) and admins (IT staff who
    manage all tickets and the knowledge base). Route guards later compare
    the user's role to the roles a route allows.

This is a *model*: how a user looks inside the app and the database. The
API-facing shapes (which must never expose `password_hash`) live in
app/schemas/auth.py.
"""

from datetime import datetime, timezone
from enum import Enum

from pydantic import BaseModel, Field


class UserRole(str, Enum):
    """The two kinds of account. Values are lowercase strings stored in MongoDB."""

    EMPLOYEE = "employee"
    ADMIN = "admin"


class User(BaseModel):
    """One account.

    `id` is optional so we can build a User before MongoDB assigns its _id
    (stored as a string here, like the other models).

    `email` is always stored lowercase, so "Ana@X.com" and "ana@x.com" are the
    same account. The repository enforces this; the unique index prevents duplicates.

    `password_hash` is an Argon2 hash, never the plain password.
    New accounts default to EMPLOYEE; admins are only created from .env at startup.
    """

    id: str | None = None
    name: str
    email: str
    password_hash: str
    role: UserRole = UserRole.EMPLOYEE
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
