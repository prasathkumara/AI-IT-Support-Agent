"""Conversation service (Phase 3).

NEW CONCEPT: service layer
    The service holds BUSINESS LOGIC — the rules and steps for doing something.
    It calls the repository to read/write data, but never touches MongoDB
    directly. Right now the logic is simple (just create/fetch), but as the app
    grows, rules like "a conversation can't be completed twice" or "creating a
    ticket closes the conversation" will live here, not in the routes.

WHY separate from the route?
    The route's job is only to handle HTTP (read the request, return a response).
    Keeping business logic here means we could later call these same functions
    from the AI agent, a background job, or a test — not just from an HTTP route.
"""

from app.ai.agent.graph import run_agent
from app.models.conversation import Conversation, HistorySummary, Message
from app.repositories import conversation_repository


def create_conversation(owner: str) -> Conversation:
    """Start a new, empty, active conversation owned by `owner` (their email)."""
    # Build a fresh Conversation model. Status defaults to ACTIVE and messages
    # to an empty list (see the model's defaults).
    conversation = Conversation(employee_id=owner)
    # Hand it to the repository to persist, and return the saved version
    # (which now has an id).
    return conversation_repository.create(conversation)


def get_conversation(conversation_id: str, owner_email: str) -> Conversation | None:
    """Fetch a conversation if it exists AND belongs to `owner_email`, else None."""
    return conversation_repository.get_owned_by_id(conversation_id, owner_email)


def list_conversations(owner_email: str, limit: int = 50) -> list[Conversation]:
    """List the caller's own conversations, newest first."""
    return conversation_repository.list_by_employee(owner_email, limit=limit)


def send_message(
    conversation_id: str, owner_email: str, user_text: str
) -> Conversation | None:
    """One chat turn: save the user's message, ask the AI, save the reply.

    This is where the data layer meets the AI layer. Steps:
      1. Load the conversation (so we have its history for context).
      2. Save the employee's new message.
      3. Build the message list and run the LangGraph agent (which calls Claude).
      4. Save the assistant's reply.
      5. Return the updated conversation (now containing both new messages).

    Returns None if the conversation doesn't exist or isn't owned by the
    caller. That check happens first, so nothing is saved and the AI is never
    called for a non-owner.
    """
    conversation = conversation_repository.get_owned_by_id(conversation_id, owner_email)
    if conversation is None:
        return None

    # 2. Persist the employee's message first.
    conversation_repository.add_message(
        conversation_id, Message(role="user", content=user_text)
    )

    # 3. Build the message history in the LLM format the agent expects.
    #    We include prior messages plus the new one so Claude has full context.
    history = [
        {"role": m.role, "content": m.content} for m in conversation.messages
    ]
    history.append({"role": "user", "content": user_text})
    reply_text = run_agent(history)

    # 4. Persist the assistant's reply and return the fully-updated conversation.
    return conversation_repository.add_message(
        conversation_id, Message(role="assistant", content=reply_text)
    )


def _normalize(text: str) -> str:
    """Collapse every run of whitespace into one space and trim the ends."""
    return " ".join(text.split())


def _shorten(normalized_text: str, max_length: int) -> str:
    """Cut text to `max_length` characters, adding "…" only if something was cut."""
    if len(normalized_text) <= max_length:
        return normalized_text
    return normalized_text[:max_length] + "…"


def _to_summary(conversation: Conversation) -> HistorySummary:
    """Turn a full Conversation into a lightweight history entry (no messages)."""
    messages = conversation.messages
    first_user_message = next((m for m in messages if m.role == "user"), None)
    title = (
        _shorten(_normalize(first_user_message.content), 60)
        if first_user_message is not None
        else "Untitled conversation"
    )
    preview = _shorten(_normalize(messages[-1].content), 100) if messages else ""
    return HistorySummary(
        id=conversation.id,
        title=title,
        preview=preview,
        message_count=len(messages),
        updated_at=conversation.updated_at,
    )


def list_conversation_history(owner_email: str, limit: int = 50) -> list[HistorySummary]:
    """List the caller's non-empty conversations as lightweight summaries.

    The repository returns only this owner's conversations that have at least
    one message, most recently active first. We convert each one into a
    HistorySummary (title, preview, count, updated_at) so the response never
    carries the full message list.
    """
    conversations = conversation_repository.list_history_by_employee(
        owner_email, limit=limit
    )
    return [_to_summary(c) for c in conversations]
