"""Unit tests for the pure helpers in conversation_service (chat-history spec).

These helpers need no database, no network and no AI, so the tests are fast
and deterministic.
"""

from datetime import datetime, timedelta, timezone

from app.models.conversation import Conversation, Message
from app.services.conversation_service import _normalize, _shorten, _to_summary

ELLIPSIS = "\u2026"


def _conversation(*messages: tuple[str, str], updated_at: datetime | None = None) -> Conversation:
    kwargs = {"updated_at": updated_at} if updated_at else {}
    return Conversation(
        id="abc123",
        employee_id="emp@example.com",
        messages=[Message(role=r, content=c) for r, c in messages],
        **kwargs,
    )


# --- _normalize -------------------------------------------------------------


def test_normalize_collapses_spaces_tabs_newlines_and_trims():
    assert _normalize("  hello \t\t world\n\nagain \r\n ") == "hello world again"


def test_normalize_empty_and_whitespace_only():
    assert _normalize("") == ""
    assert _normalize(" \t\n ") == ""


# --- _shorten ---------------------------------------------------------------


def test_shorten_leaves_text_at_limit_untouched():
    text = "a" * 60
    assert _shorten(text, 60) == text


def test_shorten_cuts_and_adds_real_ellipsis_over_limit():
    result = _shorten("a" * 61, 60)
    assert result == "a" * 60 + ELLIPSIS
    assert result.endswith("\u2026")
    assert "..." not in result


# --- _to_summary: title -----------------------------------------------------


def test_title_exactly_60_chars_has_no_ellipsis():
    summary = _to_summary(_conversation(("user", "b" * 60)))
    assert summary.title == "b" * 60


def test_title_61_chars_is_cut_to_60_plus_ellipsis():
    summary = _to_summary(_conversation(("user", "b" * 61)))
    assert summary.title == "b" * 60 + ELLIPSIS


def test_title_is_normalized():
    summary = _to_summary(_conversation(("user", "  my\tVPN \n is   down ")))
    assert summary.title == "my VPN is down"


def test_title_untitled_when_no_user_message():
    summary = _to_summary(_conversation(("assistant", "Hello, how can I help?")))
    assert summary.title == "Untitled conversation"


def test_title_uses_first_user_message_when_assistant_is_first():
    summary = _to_summary(
        _conversation(
            ("assistant", "Welcome!"),
            ("user", "first question"),
            ("user", "second question"),
        )
    )
    assert summary.title == "first question"


# --- _to_summary: preview ---------------------------------------------------


def test_preview_uses_last_message_regardless_of_role():
    by_assistant = _to_summary(_conversation(("user", "q"), ("assistant", "the answer")))
    by_user = _to_summary(_conversation(("assistant", "a"), ("user", "follow up")))
    assert by_assistant.preview == "the answer"
    assert by_user.preview == "follow up"


def test_preview_exactly_100_chars_has_no_ellipsis():
    summary = _to_summary(_conversation(("user", "q"), ("assistant", "c" * 100)))
    assert summary.preview == "c" * 100


def test_preview_101_chars_is_cut_to_100_plus_ellipsis():
    summary = _to_summary(_conversation(("user", "q"), ("assistant", "c" * 101)))
    assert summary.preview == "c" * 100 + ELLIPSIS


# --- _to_summary: count, id, timestamp --------------------------------------


def test_message_count_matches_number_of_messages():
    summary = _to_summary(
        _conversation(("user", "1"), ("assistant", "2"), ("user", "3"))
    )
    assert summary.message_count == 3
    assert summary.id == "abc123"


def test_updated_at_stays_timezone_aware_utc():
    stamp = datetime(2024, 5, 1, 12, 0, tzinfo=timezone.utc)
    summary = _to_summary(_conversation(("user", "hi"), updated_at=stamp))
    assert summary.updated_at == stamp
    assert summary.updated_at.tzinfo is not None
    assert summary.updated_at.utcoffset() == timedelta(0)
