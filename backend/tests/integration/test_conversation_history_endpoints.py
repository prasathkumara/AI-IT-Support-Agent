"""Integration tests for GET /conversations/history (chat-history feature).

NEW CONCEPT: integration test
    A unit test checks one function alone. An integration test sends a real HTTP
    request through the whole stack (route -> service -> repository) against a
    fake in-memory MongoDB (the autouse `mongo_db` fixture in conftest.py). It
    proves the layers work together.

We reuse the fixtures and login helpers from test_ownership.py by importing
them. Importing a pytest fixture into a test module makes it available there.
"""

from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

# Reused from test_ownership.py: the `client` fixture, the user fixtures, and
# the register/admin helpers. (pytest finds fixtures by name in this module.)
from tests.integration.test_ownership import (  # noqa: F401
    admin_headers,
    client,
    employee_headers,
    other_headers,
)

EMPLOYEE = "emp@example.com"
OTHER = "other@example.com"
ADMIN = "adm@example.com"

BASE_TIME = datetime(2024, 1, 1, 12, 0, 0)
SUMMARY_KEYS = {"id", "title", "preview", "message_count", "updated_at"}


def _insert(mongo_db, owner, *, messages=1, minutes=0, text="hello world"):
    """Insert a conversation directly into the DB and return its id string.

    `minutes` offsets updated_at from BASE_TIME so tests control ordering.
    """
    when = BASE_TIME + timedelta(minutes=minutes)
    msgs = [
        {
            "role": "user" if i % 2 == 0 else "assistant",
            "content": f"{text} {i}",
            "created_at": when,
        }
        for i in range(messages)
    ]
    result = mongo_db["conversations"].insert_one(
        {
            "employee_id": owner,
            "status": "active",
            "messages": msgs,
            "created_at": when,
            "updated_at": when,
        }
    )
    return str(result.inserted_id)


class TestHistoryShape:
    def test_each_item_has_exactly_the_summary_fields_and_no_messages(
        self, client, mongo_db, employee_headers
    ):
        _insert(mongo_db, EMPLOYEE, messages=3)

        response = client.get("/conversations/history", headers=employee_headers)

        assert response.status_code == 200
        body = response.json()
        assert len(body) == 1
        assert set(body[0].keys()) == SUMMARY_KEYS
        assert "messages" not in body[0]
        assert body[0]["message_count"] == 3


class TestEmptyConversations:
    def test_empty_conversations_are_excluded(
        self, client, mongo_db, employee_headers
    ):
        _insert(mongo_db, EMPLOYEE, messages=0, minutes=5)
        kept = _insert(mongo_db, EMPLOYEE, messages=1, minutes=1)

        body = client.get("/conversations/history", headers=employee_headers).json()

        assert [item["id"] for item in body] == [kept]

    def test_user_with_no_conversations_gets_200_and_empty_list(
        self, client, employee_headers
    ):
        response = client.get("/conversations/history", headers=employee_headers)

        assert response.status_code == 200
        assert response.json() == []


class TestOrderingAndLimit:
    def test_newest_updated_at_comes_first(self, client, mongo_db, employee_headers):
        # Insert out of order so the result can't just be insertion order.
        middle = _insert(mongo_db, EMPLOYEE, minutes=10)
        newest = _insert(mongo_db, EMPLOYEE, minutes=30)
        oldest = _insert(mongo_db, EMPLOYEE, minutes=1)

        body = client.get("/conversations/history", headers=employee_headers).json()

        assert [item["id"] for item in body] == [newest, middle, oldest]

    def test_default_limit_returns_at_most_50(
        self, client, mongo_db, employee_headers
    ):
        for i in range(55):
            _insert(mongo_db, EMPLOYEE, minutes=i)

        body = client.get("/conversations/history", headers=employee_headers).json()

        assert len(body) == 50

    def test_limit_2_returns_the_two_newest(self, client, mongo_db, employee_headers):
        _insert(mongo_db, EMPLOYEE, minutes=1)
        second = _insert(mongo_db, EMPLOYEE, minutes=20)
        newest = _insert(mongo_db, EMPLOYEE, minutes=30)
        _insert(mongo_db, EMPLOYEE, minutes=10)

        body = client.get(
            "/conversations/history?limit=2", headers=employee_headers
        ).json()

        assert [item["id"] for item in body] == [newest, second]

    @pytest.mark.parametrize("bad_limit", ["0", "101", "abc"])
    def test_invalid_limit_returns_422_without_history(
        self, client, mongo_db, employee_headers, bad_limit
    ):
        marker = _insert(mongo_db, EMPLOYEE, text="secret-history-marker")

        response = client.get(
            f"/conversations/history?limit={bad_limit}", headers=employee_headers
        )

        assert response.status_code == 422
        # The error body must be a validation error, not a list of summaries.
        assert not isinstance(response.json(), list)
        assert marker not in response.text
        assert "secret-history-marker" not in response.text


class TestAuthAndOwnership:
    def test_no_token_returns_401(self, client):
        response = client.get("/conversations/history")

        assert response.status_code == 401

    def test_user_never_sees_another_users_conversations(
        self, client, mongo_db, employee_headers, other_headers
    ):
        mine = _insert(mongo_db, EMPLOYEE, minutes=1)
        theirs = _insert(mongo_db, OTHER, minutes=2)

        mine_body = client.get("/conversations/history", headers=employee_headers)
        theirs_body = client.get("/conversations/history", headers=other_headers)

        assert [i["id"] for i in mine_body.json()] == [mine]
        assert [i["id"] for i in theirs_body.json()] == [theirs]

    def test_admin_gets_only_their_own_conversations(
        self, client, mongo_db, employee_headers, admin_headers
    ):
        _insert(mongo_db, EMPLOYEE, minutes=1)
        admin_own = _insert(mongo_db, ADMIN, minutes=2)

        body = client.get("/conversations/history", headers=admin_headers).json()

        assert [item["id"] for item in body] == [admin_own]

    def test_employee_id_query_param_is_ignored(
        self, client, mongo_db, employee_headers, other_headers
    ):
        mine = _insert(mongo_db, EMPLOYEE, minutes=1)
        _insert(mongo_db, OTHER, minutes=2)

        response = client.get(
            f"/conversations/history?employee_id={OTHER}", headers=employee_headers
        )

        assert response.status_code == 200
        assert [item["id"] for item in response.json()] == [mine]


class TestRouting:
    def test_history_path_is_not_treated_as_a_conversation_id(
        self, client, employee_headers
    ):
        """If /{conversation_id} matched first, this would be a 404."""
        response = client.get("/conversations/history", headers=employee_headers)

        assert response.status_code == 200
        assert isinstance(response.json(), list)


class TestReadOnly:
    def test_calling_history_does_not_change_stored_data(
        self, client, mongo_db, employee_headers
    ):
        cid = _insert(mongo_db, EMPLOYEE, messages=2, minutes=7)
        before = mongo_db["conversations"].find_one({"_id": ObjectId(cid)})

        response = client.get("/conversations/history", headers=employee_headers)
        assert response.status_code == 200

        after = mongo_db["conversations"].find_one({"_id": ObjectId(cid)})
        assert after["messages"] == before["messages"]
        assert after["updated_at"] == before["updated_at"]
        assert after == before


class TestOpenOneConversation:
    """GET /conversations/{id}: the detail view used when a history item is opened."""

    def test_owner_gets_every_message_in_saved_order(
        self, client, mongo_db, employee_headers
    ):
        cid = _insert(mongo_db, EMPLOYEE, messages=4, text="step")

        response = client.get(f"/conversations/{cid}", headers=employee_headers)

        assert response.status_code == 200
        body = response.json()
        assert body["id"] == cid
        messages = body["messages"]
        # Same count and same order as saved (roles alternate user/assistant).
        assert [m["content"] for m in messages] == [f"step {i}" for i in range(4)]
        assert [m["role"] for m in messages] == [
            "user",
            "assistant",
            "user",
            "assistant",
        ]
        # Every message carries role, content and created_at.
        for message in messages:
            assert {"role", "content", "created_at"} <= set(message.keys())
            assert message["created_at"]

    def test_non_owner_gets_same_404_as_a_nonexistent_id(
        self, client, mongo_db, employee_headers, other_headers, admin_headers
    ):
        owned_by_employee = _insert(mongo_db, EMPLOYEE, messages=2)
        missing_id = str(ObjectId())  # valid id format, but no such document

        baseline = client.get(f"/conversations/{missing_id}", headers=other_headers)
        assert baseline.status_code == 404

        # A different employee and an admin must not be able to tell the
        # conversation exists: same status and byte-identical body.
        for headers in (other_headers, admin_headers):
            response = client.get(
                f"/conversations/{owned_by_employee}", headers=headers
            )
            assert response.status_code == 404
            assert response.json() == baseline.json()
            assert response.text == baseline.text
