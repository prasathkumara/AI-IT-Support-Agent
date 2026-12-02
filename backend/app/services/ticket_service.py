"""Ticket service — business logic for employee ticket creation.

Same service-layer idea as conversation_service.py: the rules and steps live
here, the route just handles HTTP, and the repository does the DB work. Keeping
logic here means the AI chat escalation flow, a background job, or a test could
all create tickets the same way.
"""

from app.core.config import get_settings
from app.integrations.email import send_email
from app.integrations.email import templates as email_templates
from app.models.ticket import Ticket, TicketCategory, TicketPriority
from app.models.user import User, UserRole
from app.repositories import ticket_repository


def _notify(ticket: Ticket, build: "callable") -> None:
    """Send one ticket notification email — best-effort, never raises.

    `build` is one of the functions in email.templates (e.g. ticket_created).
    We call it to get (subject, body), then hand that to send_email. Any failure
    is already swallowed inside send_email, so a broken mail server can NEVER
    stop a ticket from being created/updated. We also guard against a missing
    requester email just in case.

    NEW CONCEPT: passing a function as an argument.
        `build` is a function we RECEIVE and then CALL. This lets the three
        call sites below share one helper while each supplies its own template.
    """
    if not ticket.requester_email:
        return
    subject, body = build(ticket)
    send_email(ticket.requester_email, subject, body)


def create_ticket(
    requester_name: str,
    requester_email: str,
    subject: str,
    description: str,
    category: TicketCategory = TicketCategory.OTHER,
    priority: TicketPriority = TicketPriority.MEDIUM,
) -> Ticket:
    """Create a new OPEN ticket for an employee and return it (with its id).

    The server owns the defaults: status starts OPEN (from the model), the
    friendly id and created_at are set during persistence. The caller only
    supplies the human-entered details plus who is raising it.
    """
    ticket = Ticket(
        requester_name=requester_name,
        requester_email=requester_email,
        subject=subject,
        description=description,
        category=category,
        priority=priority,
    )
    created = ticket_repository.create(ticket)
    # Notify the IT ADMIN that a new ticket arrived (best-effort). The alert is
    # sent to SUPPORT_ADMIN_EMAIL, FROM our system address, with Reply-To set to
    # the employee so the admin can reply straight to them. If the admin address
    # or SMTP isn't configured, this quietly does nothing - the ticket is still
    # safely saved above.
    admin_email = get_settings().support_admin_email
    if admin_email:
        subject, body = email_templates.ticket_created_admin_alert(created)
        send_email(admin_email, subject, body, reply_to=created.requester_email or None)
    return created


def get_ticket(ticket_id: str, viewer: User) -> Ticket | None:
    """Fetch one ticket if `viewer` may see it, else None.

    Admins can see any ticket. Everyone else only sees tickets whose
    requester_email matches their own email (compared in lowercase). A missing
    ticket and someone else's ticket both return None, so the route answers
    with the same 404 and never confirms that the ticket exists.
    """
    ticket = ticket_repository.get_by_id(ticket_id)
    if ticket is None:
        return None
    if viewer.role == UserRole.ADMIN:
        return ticket
    if (ticket.requester_email or "").strip().lower() == viewer.email.strip().lower():
        return ticket
    return None


def list_employee_tickets(requester_email: str, limit: int = 100) -> list[Ticket]:
    """List the tickets raised by one employee, newest first."""
    return ticket_repository.list_by_employee(requester_email, limit=limit)

# ---------------------------------------------------------------------------
# Admin actions (admin ticket slice)
# ---------------------------------------------------------------------------
# These hold the BUSINESS RULES for what assigning/resolving means. The route
# just calls them; the repository just stores what we tell it. The assignee and
# resolver details come from the signed-in admin's token (the route passes the
# admin's name and email), never from the request body.

from datetime import datetime, timezone

from app.models.ticket import TicketStatus


def list_all_tickets(limit: int = 500) -> list[Ticket]:
    """List every ticket in the system, newest first (admin overview)."""
    return ticket_repository.list_all(limit=limit)


def assign_ticket(
    ticket_id: str, assignee_name: str, assignee_email: str
) -> Ticket | None:
    """Assign a ticket to an IT admin.

    RULE: assigning a ticket that is still OPEN moves it to IN_PROGRESS (work has
    started). We do NOT change the status of an already-resolved ticket. Returns
    the updated ticket, or None if the id doesn't exist.
    """
    ticket = ticket_repository.get_by_id(ticket_id)
    if ticket is None:
        return None

    patch: dict = {
        "assignee_name": assignee_name,
        "assignee_email": assignee_email,
    }
    # Only bump an OPEN ticket to IN_PROGRESS; leave RESOLVED tickets as-is.
    if ticket.status == TicketStatus.OPEN:
        patch["status"] = TicketStatus.IN_PROGRESS.value

    updated = ticket_repository.update(ticket_id, patch)
    # Let the requester know someone is now on it (only if the update succeeded).
    if updated is not None:
        _notify(updated, email_templates.ticket_assigned)
    return updated


def resolve_ticket(
    ticket_id: str,
    resolver_name: str | None = None,
    resolver_email: str | None = None,
) -> Ticket | None:
    """Mark a ticket RESOLVED and stamp the resolved time.

    RULE: if the ticket has no assignee yet, we assign it to whoever resolved it
    (so a resolved ticket always shows who handled it). An already-resolved
    ticket is returned unchanged. Returns None if the id doesn't exist.
    """
    ticket = ticket_repository.get_by_id(ticket_id)
    if ticket is None:
        return None
    if ticket.status == TicketStatus.RESOLVED:
        return ticket  # already resolved; nothing to do

    patch: dict = {
        "status": TicketStatus.RESOLVED.value,
        "resolved_at": datetime.now(timezone.utc),
    }
    # If unassigned, credit the resolver as the assignee.
    if not ticket.assignee_email and resolver_email:
        patch["assignee_name"] = resolver_name
        patch["assignee_email"] = resolver_email

    updated = ticket_repository.update(ticket_id, patch)
    # Tell the requester their issue is resolved (only if the update succeeded).
    if updated is not None:
        _notify(updated, email_templates.ticket_resolved)
    return updated


def set_status(ticket_id: str, new_status: TicketStatus) -> Ticket | None:
    """Set a ticket to ANY status (free transitions - admin dropdown).

    Rules kept minimal (per the agreed design - no enforced transition order):
      - Moving INTO Resolved or Closed stamps `resolved_at` (if not already set),
        so we record WHEN it was completed.
      - Moving BACK to Open or In Progress clears `resolved_at` (the ticket is
        active again, so a stale "resolved on" date would be misleading).

    Returns the updated ticket, or None if the id doesn't exist.
    """
    from datetime import datetime, timezone

    ticket = ticket_repository.get_by_id(ticket_id)
    if ticket is None:
        return None

    # Remember the status BEFORE the change so we can decide whether to email.
    # Re-selecting the same status in the dropdown is a no-op — we must not spam
    # the requester for a change that didn't actually happen.
    status_changed = ticket.status != new_status

    patch: dict = {"status": new_status.value}

    if new_status in (TicketStatus.RESOLVED, TicketStatus.CLOSED):
        # Stamp completion time if we don't already have one.
        if ticket.resolved_at is None:
            patch["resolved_at"] = datetime.now(timezone.utc)
    else:
        # Back to an active state - drop any old completion timestamp.
        if ticket.resolved_at is not None:
            patch["resolved_at"] = None

    updated = ticket_repository.update(ticket_id, patch)

    # Email the requester about the new status — but ONLY if it really changed
    # and the update succeeded. Best-effort, so email never blocks the update.
    if updated is not None and status_changed:
        _notify(updated, email_templates.ticket_status_changed)

    return updated
