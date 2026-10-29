"""Email message templates for ticket notifications.

WHAT THIS FILE DOES
-------------------
It builds the (subject, body) text for each kind of ticket email. It does NOT
send anything — sending is sender.py's job, and deciding WHEN to send is
ticket_service's job. This file only answers "what does the email SAY?".

WHY SEPARATE FROM SENDING
    Keeping wording here means you can reword any notification without touching
    business logic or SMTP code. Each function returns a simple (subject, body)
    tuple that send_email() can deliver as-is.

NEW CONCEPT: a tuple return.
    `return subject, body` hands back TWO values at once. The caller unpacks
    them with `subject, body = build_...()`. It's a lightweight way to return a
    small, fixed group of related values without a whole class.
"""

from app.models.ticket import Ticket, TicketStatus


def ticket_created_admin_alert(ticket: Ticket) -> tuple[str, str]:
    """Email sent to the IT ADMIN when an employee raises a new ticket.

    This goes to the support admin inbox (see SUPPORT_ADMIN_EMAIL) so the team
    knows a new request arrived. The email is sent FROM our system address with
    Reply-To set to the employee, so the admin can reply straight to them.
    """
    subject = f"[{ticket.id}] New ticket from {ticket.requester_name}: {ticket.subject}"
    body = (
        f"A new support ticket has been raised.\n\n"
        f"  Ticket:    {ticket.id}\n"
        f"  From:      {ticket.requester_name} <{ticket.requester_email}>\n"
        f"  Subject:   {ticket.subject}\n"
        f"  Category:  {ticket.category.value}\n"
        f"  Priority:  {ticket.priority.value}\n"
        f"  Status:    {ticket.status.value}\n\n"
        f"Description:\n{ticket.description}\n\n"
        f"Reply to this email to respond directly to the employee.\n\n"
        f"— AI IT Support"
    )
    return subject, body


def ticket_assigned(ticket: Ticket) -> tuple[str, str]:
    """Email sent to the requester when an IT admin picks up the ticket."""
    assignee = ticket.assignee_name or "an IT specialist"
    subject = f"[{ticket.id}] Someone is working on your request"
    body = (
        f"Hi {ticket.requester_name},\n\n"
        f"Good news — {assignee} has picked up your ticket and started working "
        f"on it.\n\n"
        f"  Ticket:   {ticket.id}\n"
        f"  Subject:  {ticket.subject}\n"
        f"  Status:   {ticket.status.value}\n\n"
        f"— IT Support"
    )
    return subject, body


def ticket_resolved(ticket: Ticket) -> tuple[str, str]:
    """Email sent to the requester when the ticket is marked resolved."""
    subject = f"[{ticket.id}] Your request has been resolved"
    body = (
        f"Hi {ticket.requester_name},\n\n"
        f"Your ticket has been marked as resolved. If everything looks good, no "
        f"action is needed. If you're still having trouble, just reply and we'll "
        f"reopen it.\n\n"
        f"  Ticket:   {ticket.id}\n"
        f"  Subject:  {ticket.subject}\n"
        f"  Status:   {ticket.status.value}\n\n"
        f"— IT Support"
    )
    return subject, body


# A short, friendly sentence for each status, used by the generic
# status-change email below. Using a dict keyed by the status value keeps the
# wording in one readable place and avoids a long if/elif chain.
#
# NEW CONCEPT: a lookup dict instead of if/elif.
#   Mapping each status to its sentence is clearer and easier to extend than
#   branching logic. `.get(..., default)` safely handles any unexpected value.
_STATUS_SENTENCE = {
    TicketStatus.OPEN.value: "Your ticket has been reopened and is back in our queue.",
    TicketStatus.IN_PROGRESS.value: "Your ticket is now being worked on.",
    TicketStatus.RESOLVED.value: "Your ticket has been marked as resolved.",
    TicketStatus.CLOSED.value: "Your ticket has been closed.",
}


def ticket_status_changed(ticket: Ticket) -> tuple[str, str]:
    """Generic email for ANY status change made from the admin dropdown.

    Works for Open / In Progress / Resolved / Closed. The specific wording comes
    from the _STATUS_SENTENCE lookup above, with a safe fallback.
    """
    sentence = _STATUS_SENTENCE.get(
        ticket.status.value,
        f"Your ticket status is now {ticket.status.value}.",
    )
    subject = f"[{ticket.id}] Status update: {ticket.status.value}"
    body = (
        f"Hi {ticket.requester_name},\n\n"
        f"{sentence}\n\n"
        f"  Ticket:   {ticket.id}\n"
        f"  Subject:  {ticket.subject}\n"
        f"  Status:   {ticket.status.value}\n\n"
        f"— IT Support"
    )
    return subject, body
