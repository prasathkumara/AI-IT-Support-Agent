"use client";

// SupportContext - the single source of shared client state for the app.
//
// New concept: React Context. Context lets any component read shared state
// without passing props through every level. Here it holds the signed-in user,
// the ticket lists and the activity feed.
//
// AUTH (real, backed by the API):
//   - `login` calls POST /auth/login and stores the token + profile.
//   - On page load we ask GET /auth/me to confirm the stored token is still
//     valid. Until that answers, `authStatus` is "restoring" and `user` is
//     null, so a stale profile is never shown.
//   - The ROLE always comes from the server's answer, never from the email.
//
// TICKETS (real): employees load their own tickets, admins load every ticket.
// ACTIVITY: local-only for now (no backend endpoint), starts empty.
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  assignTicketApi,
  createTicket,
  getMe,
  listAllTickets,
  listMyTickets,
  loginApi,
  resolveTicketApi,
  setTicketStatusApi,
} from "@/lib/api";
import { clearSession, loadSession, saveSession, updateStoredUser } from "@/lib/session";
import { createId } from "@/lib/utils";
import type { ActivityItem, AuthUser, Ticket, TicketDraft, TicketStatus, UserRole } from "@/types";

/** Where each role lands after signing in. */
export function homePathFor(role: UserRole): string {
  return role === "admin" ? "/admin" : "/ai-support";
}

// New concept: a union type. `AuthStatus` can only be one of these three
// strings, so the compiler stops us from checking for a misspelled state.
export type AuthStatus = "restoring" | "authenticated" | "unauthenticated";

interface SupportContextValue {
  /** "restoring" while we verify a stored token with the server. */
  authStatus: AuthStatus;
  /** Kept for existing callers: true once the restore check has finished. */
  hydrated: boolean;
  /** The signed-in user, or null (also null while restoring). */
  user: AuthUser | null;
  /** Every ticket in the system - loaded from the backend for admins. */
  tickets: Ticket[];
  /** True while the admin's all-tickets list is loading from the backend. */
  ticketsLoading: boolean;
  /** The signed-in employee's own tickets - loaded from the backend. */
  myTickets: Ticket[];
  /** True while the employee's tickets are being fetched from the backend. */
  myTicketsLoading: boolean;
  /** Activity relevant to the signed-in user (local-only). */
  activity: ActivityItem[];
  /** Sign in with the API. Rejects with an ApiError on failure. */
  login: (email: string, password: string) => Promise<AuthUser>;
  /** Sign out: clears the stored session and all per-user state. */
  logout: () => void;
  /** Update state after the API client reported a 401 (it already cleared storage). */
  markSignedOut: () => void;
  /** Create a ticket via the backend. */
  addTicket: (draft: TicketDraft) => Promise<Ticket>;
  /** Admin: assign a ticket to the signed-in admin. Calls the backend. */
  assignTicket: (id: string) => void;
  /** Admin: resolve a ticket. Calls the backend. */
  resolveTicket: (id: string) => void;
  /** Admin: set a ticket to any status (Open/In Progress/Resolved/Closed). */
  setTicketStatus: (id: string, status: TicketStatus) => void;
}

const SupportContext = createContext<SupportContextValue | null>(null);

export function SupportProvider({ children }: { children: ReactNode }) {
  const [authStatus, setAuthStatus] = useState<AuthStatus>("restoring");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [ticketsLoading, setTicketsLoading] = useState(false);
  const [myTickets, setMyTickets] = useState<Ticket[]>([]);
  const [myTicketsLoading, setMyTicketsLoading] = useState(false);
  const [activity, setActivity] = useState<ActivityItem[]>([]);

  const hydrated = authStatus !== "restoring";

  // Restore a session once, after the first client render.
  useEffect(() => {
    const stored = loadSession();
    if (!stored) {
      setAuthStatus("unauthenticated");
      return;
    }
    // Stay "restoring" (user stays null) until the server confirms the token.
    let cancelled = false;
    getMe()
      .then((me) => {
        if (cancelled) return;
        updateStoredUser(me);
        setUser(me);
        setAuthStatus("authenticated");
      })
      .catch(() => {
        if (cancelled) return;
        // 401: the API client already cleared the stored session.
        // Network error or 5xx: we cannot tell if the token is good, so we
        // keep it stored (a later reload may succeed) but treat this visit
        // as signed out.
        setUser(null);
        setAuthStatus("unauthenticated");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load the signed-in EMPLOYEE's own tickets from the backend.
  useEffect(() => {
    if (!user?.id || user.role !== "employee") {
      setMyTickets([]);
      return;
    }
    let cancelled = false;
    setMyTicketsLoading(true);
    listMyTickets()
      .then((list) => {
        if (!cancelled) setMyTickets(list);
      })
      .catch(() => {
        if (!cancelled) setMyTickets([]);
      })
      .finally(() => {
        if (!cancelled) setMyTicketsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  // Load ALL tickets from the backend when an ADMIN is signed in.
  useEffect(() => {
    if (!user?.id || user.role !== "admin") {
      setTickets([]);
      return;
    }
    let cancelled = false;
    setTicketsLoading(true);
    listAllTickets()
      .then((list) => {
        if (!cancelled) setTickets(list);
      })
      .catch(() => {
        if (!cancelled) setTickets([]);
      })
      .finally(() => {
        if (!cancelled) setTicketsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id, user?.role]);

  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    const result = await loginApi(email, password);
    // Save first so the very next API call (loading tickets) carries the token.
    saveSession({ token: result.access_token, user: result.user });
    setUser(result.user);
    setAuthStatus("authenticated");
    return result.user;
  }, []);

  const logout = useCallback(() => {
    clearSession();
    setUser(null);
    setActivity([]);
    setAuthStatus("unauthenticated");
  }, []);

  const markSignedOut = useCallback(() => {
    setUser(null);
    setActivity([]);
    setAuthStatus("unauthenticated");
  }, []);

  const pushActivity = useCallback((item: ActivityItem) => {
    setActivity((prev) => [item, ...prev]);
  }, []);

  // Replace a ticket in BOTH lists with the server-updated version.
  const applyTicketUpdate = useCallback((updated: Ticket) => {
    const swap = (list: Ticket[]) => list.map((t) => (t.id === updated.id ? updated : t));
    setTickets(swap);
    setMyTickets(swap);
  }, []);

  // Create a ticket on the backend. The server takes the requester from the
  // token, so we send only the four ticket fields.
  const addTicket = useCallback(
    async (draft: TicketDraft): Promise<Ticket> => {
      const created = await createTicket({
        subject: draft.subject,
        description: draft.description,
        category: draft.category,
        priority: draft.priority,
      });
      setMyTickets((prev) => [created, ...prev]);
      pushActivity({
        id: createId("act"),
        kind: "ticket-created",
        recipientEmail: created.requesterEmail,
        title: `${created.id} created`,
        description: `"${created.subject}" was sent to the IT team.`,
        createdAt: created.createdAt,
      });
      return created;
    },
    [pushActivity],
  );

  // ADMIN: assign to the signed-in admin (the server reads who from the token).
  const assignTicket = useCallback(
    (id: string) => {
      const ticket = tickets.find((t) => t.id === id);
      if (!ticket || ticket.status === "Resolved") return;
      (async () => {
        try {
          const updated = await assignTicketApi(id);
          applyTicketUpdate(updated);
          pushActivity({
            id: createId("act"),
            kind: "ticket-update",
            recipientEmail: ticket.requesterEmail,
            title: `${id} assigned to ${updated.assigneeName ?? "IT"}`,
            description: `${updated.assigneeName ?? "IT"} is now working on "${ticket.subject}".`,
            createdAt: new Date().toISOString(),
          });
        } catch {
          // On failure, leave state unchanged. 401/403 are handled globally.
        }
      })();
    },
    [tickets, applyTicketUpdate, pushActivity],
  );

  // ADMIN: resolve a ticket (the server credits the signed-in admin).
  const resolveTicket = useCallback(
    (id: string) => {
      const ticket = tickets.find((t) => t.id === id);
      if (!ticket || ticket.status === "Resolved") return;
      (async () => {
        try {
          const updated = await resolveTicketApi(id);
          applyTicketUpdate(updated);
          pushActivity({
            id: createId("act"),
            kind: "ticket-update",
            recipientEmail: ticket.requesterEmail,
            title: `${id} was resolved`,
            description: `${updated.assigneeName ?? "IT"} resolved "${ticket.subject}".`,
            createdAt: new Date().toISOString(),
          });
        } catch {
          // On failure, leave state unchanged.
        }
      })();
    },
    [tickets, applyTicketUpdate, pushActivity],
  );

  // ADMIN: set a ticket to any status via the dropdown.
  const setTicketStatus = useCallback(
    (id: string, status: TicketStatus) => {
      const ticket = tickets.find((t) => t.id === id) ?? myTickets.find((t) => t.id === id);
      if (!ticket || ticket.status === status) return;
      (async () => {
        try {
          const updated = await setTicketStatusApi(id, status);
          applyTicketUpdate(updated);
          pushActivity({
            id: createId("act"),
            kind: "ticket-update",
            recipientEmail: ticket.requesterEmail,
            title: `${id} status changed to ${status}`,
            description: `"${ticket.subject}" is now ${status}.`,
            createdAt: new Date().toISOString(),
          });
        } catch {
          // On failure, leave state unchanged.
        }
      })();
    },
    [tickets, myTickets, applyTicketUpdate, pushActivity],
  );

  const visibleActivity = useMemo(
    () => activity.filter((item) => !item.recipientEmail || item.recipientEmail === user?.email),
    [activity, user],
  );

  const value = useMemo<SupportContextValue>(
    () => ({
      authStatus,
      hydrated,
      user,
      tickets,
      ticketsLoading,
      myTickets,
      myTicketsLoading,
      activity: visibleActivity,
      login,
      logout,
      markSignedOut,
      addTicket,
      assignTicket,
      resolveTicket,
      setTicketStatus,
    }),
    [
      authStatus,
      hydrated,
      user,
      tickets,
      ticketsLoading,
      myTickets,
      myTicketsLoading,
      visibleActivity,
      login,
      logout,
      markSignedOut,
      addTicket,
      assignTicket,
      resolveTicket,
      setTicketStatus,
    ],
  );

  return <SupportContext.Provider value={value}>{children}</SupportContext.Provider>;
}

export function useSupport(): SupportContextValue {
  const context = useContext(SupportContext);
  if (!context) {
    throw new Error("useSupport must be used inside <SupportProvider>.");
  }
  return context;
}
