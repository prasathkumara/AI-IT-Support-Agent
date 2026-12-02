"""Integration tests for the user repository (uses mongomock via conftest)."""

import threading

import pytest

from app.models.user import User, UserRole
from app.repositories import user_repository as repo


@pytest.fixture(autouse=True)
def indexes(mongo_db):
    """Create the unique email index on the fresh fake database."""
    repo.ensure_indexes()


def _user(email: str = "Ann@Example.com", name: str = "Ann") -> User:
    return User(
        name=name,
        email=email,
        password_hash="hash",
        role=UserRole.EMPLOYEE,
    )


def test_create_then_find_by_mixed_case_email():
    created = repo.create(_user("Ann@Example.com"))

    assert created.id
    assert created.email == "ann@example.com"
    found = repo.find_by_email("ANN@example.COM")
    assert found is not None
    assert found.id == created.id
    assert repo.get_by_id(created.id).email == "ann@example.com"


def test_find_unknown_email_returns_none():
    assert repo.find_by_email("nobody@example.com") is None


@pytest.mark.parametrize("duplicate", ["ann@example.com", "ANN@EXAMPLE.COM"])
def test_duplicate_email_is_rejected_in_any_casing(duplicate):
    repo.create(_user("ann@example.com"))

    with pytest.raises(repo.DuplicateEmailError):
        repo.create(_user(duplicate, name="Other"))


@pytest.mark.parametrize("bad_id", ["", "not-an-id", "123", "z" * 24])
def test_get_by_id_with_bad_id_returns_none(bad_id):
    assert repo.get_by_id(bad_id) is None


def test_two_threads_inserting_same_email_create_one_user(mongo_db):
    barrier = threading.Barrier(2)
    outcomes: list[str] = []

    def worker():
        barrier.wait()
        try:
            repo.create(_user("race@example.com"))
            outcomes.append("created")
        except repo.DuplicateEmailError:
            outcomes.append("duplicate")

    threads = [threading.Thread(target=worker) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert sorted(outcomes) == ["created", "duplicate"]
    assert mongo_db[repo.COLLECTION_NAME].count_documents({}) == 1
