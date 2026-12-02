"""Conversation API routes (Phase 3, protected in the auth feature).

NEW CONCEPT: the route layer (the "waiter")
    A route's ONLY job is HTTP: read the incoming request, call a service to do
    the real work, and return a response. It contains no business logic and no
    database code. Notice this file imports the SERVICE, never the repository or
    MongoDB directly - that's the layering (route -> service -> repository).

NEW CONCEPT: ownership
    Every route needs a signed-in user (Depends(require_any_role)). The user's
    email is passed down so the repository only returns that user's own
    conversations. Someone else's conversation looks exactly like a missing one
    (404), even for admins, so ids can't be probed.

These endpoints:
  POST /conversations                 -> create a conversation for the caller
  GET  /conversations                 -> list the caller's conversations
  GET  /conversations/history         -> lightweight summaries of the caller's chats
  GET  /conversations/{id}            -> fetch one of the caller's conversations
  POST /conversations/{id}/messages   -> chat in one of the caller's conversations
"""

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.ai.llm.claude import ClaudeError
from app.api.dependencies import require_any_role
from app.models.user import User
from app.schemas.conversation import (
    ConversationResponse,
    HistorySummaryResponse,
    SendMessageRequest,
)
from app.services import conversation_service

# prefix="/conversations" means every route below starts with /conversations,
# so we don't repeat it. tags groups them nicely on the /docs page.
router = APIRouter(prefix="/conversations", tags=["conversations"])


def _not_found() -> HTTPException:
    return HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail="Conversation not found",
    )


@router.post("", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
def create_conversation(
    user: User = Depends(require_any_role),
) -> ConversationResponse:
    """Create a new conversation owned by the signed-in user (no request body)."""
    conversation = conversation_service.create_conversation(user.email)
    return ConversationResponse(**conversation.model_dump())


@router.get("", response_model=list[ConversationResponse])
def list_conversations(
    user: User = Depends(require_any_role),
) -> list[ConversationResponse]:
    """List the caller's own conversations, newest first."""
    conversations = conversation_service.list_conversations(user.email)
    return [ConversationResponse(**c.model_dump()) for c in conversations]


# NOTE: this MUST stay above "/{conversation_id}". FastAPI matches routes in
# the order they are declared, so otherwise "history" would be treated as a
# conversation id.
@router.get("/history", response_model=list[HistorySummaryResponse])
def get_conversation_history(
    limit: int = Query(default=50, ge=1, le=100),
    user: User = Depends(require_any_role),
) -> list[HistorySummaryResponse]:
    """List the caller's non-empty conversations as lightweight summaries."""
    summaries = conversation_service.list_conversation_history(user.email, limit=limit)
    return [HistorySummaryResponse(**s.model_dump()) for s in summaries]


@router.get("/{conversation_id}", response_model=ConversationResponse)
def get_conversation(
    conversation_id: str,
    user: User = Depends(require_any_role),
) -> ConversationResponse:
    """Fetch one of the caller's conversations, or 404."""
    conversation = conversation_service.get_conversation(conversation_id, user.email)
    if conversation is None:
        raise _not_found()
    return ConversationResponse(**conversation.model_dump())


@router.post("/{conversation_id}/messages", response_model=ConversationResponse)
def send_message(
    conversation_id: str,
    payload: SendMessageRequest,
    user: User = Depends(require_any_role),
) -> ConversationResponse:
    """Send a message to the AI and get the updated conversation back.

    Saves the user's message, runs the LangGraph agent (which calls Claude),
    saves the reply, and returns the whole conversation.
    """
    try:
        conversation = conversation_service.send_message(
            conversation_id, user.email, payload.content
        )
    except ClaudeError as exc:
        # The AI call failed. 502 = the upstream service we depend on failed.
        # Note: the user's message was already saved.
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=str(exc),
        ) from exc

    if conversation is None:
        raise _not_found()
    return ConversationResponse(**conversation.model_dump())
