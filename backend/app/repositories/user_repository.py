"""User repository: the ONLY place that talks to the `users` collection.

Same repository pattern as ticket_repository.py. Emails are stored lowercase
and a unique index guarantees one account per email.
"""

from typing import Any

from bson import ObjectId
from bson.errors import InvalidId
from pymongo import ASCENDING
from pymongo.collection import Collection
from pymongo.errors import DuplicateKeyError

from app.db.mongodb import get_database
from app.models.user import User, UserRole

COLLECTION_NAME = "users"
EMAIL_INDEX_NAME = "uniq_email"


class DuplicateEmailError(Exception):
    """Raised when creating a user whose email is already registered."""


def _collection() -> Collection:
    """Return the users collection (looked up per call, after DB startup)."""
    return get_database()[COLLECTION_NAME]


def _document_to_model(document: dict[str, Any]) -> User:
    """Turn a raw MongoDB document into a User, exposing `_id` as a str `id`."""
    document = dict(document)
    document["id"] = str(document.pop("_id"))
    return User(**document)


def ensure_indexes() -> None:
    """Create the unique email index if missing (safe to call repeatedly)."""
    _collection().create_index(
        [("email", ASCENDING)], unique=True, name=EMAIL_INDEX_NAME
    )


def create(user: User) -> User:
    """Insert a user. Raises DuplicateEmailError if the email already exists.

    Other PyMongoErrors (e.g. connection problems) are intentionally not caught.
    """
    email = user.email.lower()
    data = {
        "name": user.name,
        "email": email,
        "password_hash": user.password_hash,
        "role": UserRole(user.role).value,
        "created_at": user.created_at,
    }
    try:
        result = _collection().insert_one(data)
    except DuplicateKeyError as exc:
        raise DuplicateEmailError(email) from exc
    return user.model_copy(update={"id": str(result.inserted_id), "email": email})


def find_by_email(email: str) -> User | None:
    """Find a user by email (case-insensitive), or None."""
    document = _collection().find_one({"email": email.lower()})
    return None if document is None else _document_to_model(document)


def get_by_id(user_id: str) -> User | None:
    """Find a user by id. A malformed id returns None instead of raising."""
    try:
        object_id = ObjectId(user_id)
    except (InvalidId, TypeError):
        return None
    document = _collection().find_one({"_id": object_id})
    return None if document is None else _document_to_model(document)
