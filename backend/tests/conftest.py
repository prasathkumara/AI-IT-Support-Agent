"""Shared pytest fixtures for the whole backend test suite.

NEW CONCEPT: conftest.py
    pytest automatically loads this file and makes its fixtures available to
    every test below this folder, with no import needed.

All three fixtures are `autouse=True`, so each test gets:
  * a fresh in-memory fake MongoDB (mongomock), never the real Atlas database,
  * a cheap Argon2 hasher (fast tests),
  * a known JWT_SECRET.
Each test gets its own copy, so tests cannot affect each other.
"""

import mongomock
import pytest
from argon2 import PasswordHasher

from app.core import security
from app.core.config import get_settings
from app.db.mongodb import mongo

TEST_JWT_SECRET = "test-secret-which-is-long-enough-for-hs256"


@pytest.fixture(autouse=True)
def mongo_db(monkeypatch):
    """Point the repositories at a fresh in-memory mongomock database."""
    client = mongomock.MongoClient()
    database = client["test"]
    # `get_database()` returns `mongo.database`, so replacing it is enough.
    monkeypatch.setattr(mongo, "client", client)
    monkeypatch.setattr(mongo, "database", database)
    return database


@pytest.fixture(autouse=True)
def fast_password_hasher(monkeypatch):
    """Swap in a cheap Argon2 hasher so hashing takes milliseconds."""
    monkeypatch.setattr(
        security,
        "_hasher",
        PasswordHasher(time_cost=1, memory_cost=8, parallelism=1),
    )


@pytest.fixture(autouse=True)
def test_settings(monkeypatch):
    """Give tests a known JWT_SECRET and a clean settings cache.

    `get_settings()` is wrapped in `lru_cache`, so it would keep returning the
    first Settings object it built. We set environment variables (which win
    over backend/.env), clear the cache, and clear it again afterwards so no
    test settings leak into other tests.
    """
    monkeypatch.setenv("JWT_SECRET", TEST_JWT_SECRET)
    monkeypatch.setenv("ACCESS_TOKEN_EXPIRE_MINUTES", "60")
    get_settings.cache_clear()
    yield get_settings()
    get_settings.cache_clear()
