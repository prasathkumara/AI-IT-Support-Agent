// lib/api.ts - the single place the frontend talks to the backend.
//
// WHY THIS FILE EXISTS (same idea as the backend's repository layer):
//   Instead of scattering fetch() calls across React components, every call to
//   the backend lives here. If the API URL, shapes, or error handling change,
//   we fix ONE file. Components just call these functions and get clean data
//   back (or a clear error).
//
// ONE FUNCTION DOES ALL THE NETWORK WORK: `apiFetch`.
//   It attaches the login token, applies timeouts, and reacts to 401/403 in
//   one place, so no individual API function can forget those steps.
//
// NEW CONCEPT: NEXT_PUBLIC_ env var
//   NEXT_PUBLIC_API_BASE_URL is read from .env. The NEXT_PUBLIC_ prefix means
//   Next.js embeds it into the browser bundle (safe here: it is just a URL, not
//   a secret). We fall back to localhost:8000 so the app still works if .env is
//   missing during development.

import { clearSession, getAccessToken } from "@/lib/session";
import type {
  AuthUser,
  Ticket,
  TicketCategory,
  TicketPriority,
  TicketStatus,
} from "@/types";

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ||
  "http://localhost:8000";

/** Timeout used for login and register calls. */
const AUTH_TIMEOUT_MS = 10_000;

const NETWORK_MESSAGE = "Could not reach the server. Is the backend running?";
const FORBIDDEN_MESSAGE = "You don't have permission to do that.";

// ===========================================================================
// Errors and global auth events
// ===========================================================================

// NEW CONCEPT: a typed error
//   We throw this custom error so callers can tell an API failure apart from
//   any other kind of error, and show the user a friendly message.
//   - kind "network": the request never got an answer (server down, timeout).
//   - kind "http":    the server answered with an error status.
export class ApiError extends Error {
  status?: number; // undefined for network errors and timeouts
  kind: "network" | "http";
  fieldErrors?: Record<string, string>; // parsed from a 422 body: loc[-1] -> msg

  constructor(
    message: string,
    options: {
      status?: number;
      kind?: "network" | "http";
      fieldErrors?: Record<string, string>;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = options.status;
    this.kind = options.kind ?? "http";
    this.fieldErrors = options.fieldErrors;
  }
}

// NEW CONCEPT: event handlers registered from outside
//   This file is plain TypeScript, so it cannot use React hooks (like the
//   router or the toast). Instead, a small React component registers two
//   callbacks here, and apiFetch calls them when a 401 or 403 happens.
interface AuthEventHandlers {
  onUnauthorized: () => void;
  onForbidden: (message: string) => void;
}

let authEventHandlers: AuthEventHandlers | null = null;

export function registerAuthEventHandlers(
  handlers: AuthEventHandlers | null,
): void {
  authEventHandlers = handlers;
}

// ===========================================================================
// apiFetch: the one function that calls fetch()
// ===========================================================================

interface ApiFetchOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown; // JSON body
  form?: FormData; // multipart body (knowledge upload)
  auth?: boolean; // default true. false for /auth/login and /auth/register
  timeoutMs?: number; // auth calls pass 10_000. Chat calls pass none (AI replies can be slow)
}

/**
 * Read an error response body.
 * Backend formats:
 *   422 -> {"detail":[{"loc":["body","email"],"msg":"...","type":"..."}]}
 *   other -> {"detail":"message"}
 */
function parseErrorBody(
  data: unknown,
  fallback: string,
): { message: string; fieldErrors?: Record<string, string> } {
  const detail =
    typeof data === "object" && data !== null
      ? (data as { detail?: unknown }).detail
      : undefined;

  if (typeof detail === "string" && detail) return { message: detail };

  if (Array.isArray(detail)) {
    const fieldErrors: Record<string, string> = {};
    for (const item of detail) {
      if (typeof item !== "object" || item === null) continue;
      const { loc, msg } = item as { loc?: unknown; msg?: unknown };
      if (!Array.isArray(loc) || loc.length === 0 || typeof msg !== "string")
        continue;
      const field = String(loc[loc.length - 1]); // loc[-1] is the field name
      if (!(field in fieldErrors)) fieldErrors[field] = msg;
    }
    if (Object.keys(fieldErrors).length > 0) {
      return { message: fallback, fieldErrors };
    }
  }
  return { message: fallback };
}

export async function apiFetch<T>(
  path: string,
  options: ApiFetchOptions = {},
): Promise<T> {
  const { method = "GET", body, form, auth, timeoutMs } = options;
  const useAuth = auth !== false;

  const headers: Record<string, string> = {};
  if (useAuth) {
    const token = getAccessToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let requestBody: BodyInit | undefined;
  if (form) {
    // Do NOT set Content-Type for FormData: the browser adds it, including the
    // multipart boundary.
    requestBody = form;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }

  // NEW CONCEPT: AbortController
  //   A way to cancel a fetch. We start a timer; if it fires, we abort.
  const controller = new AbortController();
  const timer =
    timeoutMs !== undefined
      ? setTimeout(() => controller.abort(), timeoutMs)
      : undefined;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: requestBody,
      signal: controller.signal,
    });
  } catch {
    // fetch() rejects only on network-level failure or abort, not on 4xx/5xx.
    throw new ApiError(NETWORK_MESSAGE, { kind: "network" });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }

  if (!response.ok) {
    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      // No JSON body; the generic message is used.
    }
    const parsed = parseErrorBody(
      data,
      `Request failed (HTTP ${response.status}).`,
    );

    if (response.status === 401 && useAuth) {
      clearSession();
      authEventHandlers?.onUnauthorized();
    } else if (response.status === 403) {
      authEventHandlers?.onForbidden(FORBIDDEN_MESSAGE);
    }

    throw new ApiError(parsed.message, {
      status: response.status,
      kind: "http",
      fieldErrors: response.status === 422 ? parsed.fieldErrors : undefined,
    });
  }

  // 204 No Content (e.g. DELETE) has no body to parse.
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// ===========================================================================
// Auth - mirrors backend app/api/routes/auth.py
// ===========================================================================

export interface LoginResponse {
  access_token: string;
  token_type: "bearer";
  user: AuthUser;
}

/** POST /auth/register -> the new user (role is always "employee"). */
export function registerApi(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthUser> {
  return apiFetch<AuthUser>("/auth/register", {
    method: "POST",
    body: input,
    auth: false,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
}

/** POST /auth/login -> token + user. A wrong password must not sign anyone out, hence auth:false. */
export function loginApi(
  email: string,
  password: string,
): Promise<LoginResponse> {
  return apiFetch<LoginResponse>("/auth/login", {
    method: "POST",
    body: { email, password },
    auth: false,
    timeoutMs: AUTH_TIMEOUT_MS,
  });
}

/** GET /auth/me -> the signed-in user (used to restore a session on reload). */
export function getMe(): Promise<AuthUser> {
  return apiFetch<AuthUser>("/auth/me");
}

// ===========================================================================
// Chat - mirrors backend app/api/routes/conversations.py
// ===========================================================================
//
// These types match app/schemas/conversation.py on the backend. They are not
// auto-generated, so if the backend schema changes, update these too.

export interface ApiMessage {
  role: "user" | "assistant";
  content: string;
  created_at: string;
}

export interface ApiConversation {
  id: string;
  employee_id: string;
  status: string;
  messages: ApiMessage[];
  created_at: string;
  updated_at: string;
  message_count: number;
}

/**
 * Start a new conversation. The backend knows who you are from the token,
 * so no employee id is sent.
 * Mirrors: POST /conversations -> ApiConversation
 */
export function createConversation(): Promise<ApiConversation> {
  return apiFetch<ApiConversation>("/conversations", {
    method: "POST",
    body: {},
  });
}

/**
 * Send one user message and get the updated conversation back. The backend
 * runs RAG + Claude, so the LAST message is the AI answer. No timeout: AI
 * replies can be slow.
 * Mirrors: POST /conversations/{id}/messages  { content }
 */
export function sendChatMessage(
  conversationId: string,
  content: string,
): Promise<ApiConversation> {
  return apiFetch<ApiConversation>(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    { method: "POST", body: { content } },
  );
}

// One row in the chat history list: a short summary, no full messages.
// Mirrors backend HistorySummaryResponse (app/schemas/conversation.py).
export interface HistorySummary {
  id: string;
  title: string;
  preview: string;
  message_count: number;
  updated_at: string;
}

/**
 * List the signed-in user's non-empty conversations, newest-updated first.
 * Mirrors: GET /conversations/history
 */
export function getConversationHistory(): Promise<HistorySummary[]> {
  return apiFetch<HistorySummary[]>("/conversations/history");
}

/** Fetch one conversation's full messages by id. Mirrors: GET /conversations/{id} */
export function getConversation(
  conversationId: string,
): Promise<ApiConversation> {
  return apiFetch<ApiConversation>(
    `/conversations/${encodeURIComponent(conversationId)}`,
  );
}

/** Convenience: pull just the assistant's latest reply text from a conversation. */
export function latestAssistantReply(conversation: ApiConversation): string {
  for (let i = conversation.messages.length - 1; i >= 0; i--) {
    if (conversation.messages[i].role === "assistant") {
      return conversation.messages[i].content;
    }
  }
  return "";
}

// ===========================================================================
// Tickets - mirrors backend app/api/routes/tickets.py
// ===========================================================================
//
// The backend uses snake_case (requester_name); the frontend Ticket type uses
// camelCase (requesterName). We translate at this boundary with
// `apiTicketToTicket` so UI components do not need to care.

// Shape returned by the backend's TicketResponse (snake_case, as sent over JSON).
export interface ApiTicket {
  id: string;
  requester_name: string;
  requester_email: string;
  subject: string;
  category: TicketCategory;
  priority: TicketPriority;
  status: TicketStatus;
  description: string;
  assignee_name: string | null;
  assignee_email: string | null;
  resolved_at: string | null;
  created_at: string;
}

// What we send to create a ticket. The requester comes from the token on the
// server, so the client no longer sends name or email.
export interface CreateTicketPayload {
  subject: string;
  description: string;
  category: TicketCategory;
  priority: TicketPriority;
}

/** Convert a backend ApiTicket (snake_case) into the frontend Ticket (camelCase). */
export function apiTicketToTicket(t: ApiTicket): Ticket {
  return {
    id: t.id,
    requesterName: t.requester_name,
    requesterEmail: t.requester_email,
    subject: t.subject,
    category: t.category,
    priority: t.priority,
    status: t.status,
    description: t.description,
    assigneeName: t.assignee_name ?? undefined,
    assigneeEmail: t.assignee_email ?? undefined,
    resolvedAt: t.resolved_at ?? undefined,
    createdAt: t.created_at,
  };
}

/** Mirrors: POST /tickets  { subject, description, category, priority } */
export async function createTicket(
  payload: CreateTicketPayload,
): Promise<Ticket> {
  const created = await apiFetch<ApiTicket>("/tickets", {
    method: "POST",
    body: payload,
  });
  return apiTicketToTicket(created);
}

/** List the signed-in user's own tickets, newest first. Mirrors: GET /tickets */
export async function listMyTickets(): Promise<Ticket[]> {
  const tickets = await apiFetch<ApiTicket[]>("/tickets");
  return tickets.map(apiTicketToTicket);
}

/** Fetch one ticket by its friendly id (e.g. TICKET-1). Mirrors: GET /tickets/{id} */
export async function getTicket(ticketId: string): Promise<Ticket> {
  const ticket = await apiFetch<ApiTicket>(
    `/tickets/${encodeURIComponent(ticketId)}`,
  );
  return apiTicketToTicket(ticket);
}

/** List EVERY ticket, newest first (admin view). Mirrors: GET /tickets/all */
export async function listAllTickets(): Promise<Ticket[]> {
  const tickets = await apiFetch<ApiTicket[]>("/tickets/all");
  return tickets.map(apiTicketToTicket);
}

/**
 * Assign a ticket to the signed-in admin. An Open ticket becomes In Progress.
 * Mirrors: PATCH /tickets/{id}/assign (no body; the admin comes from the token)
 */
export async function assignTicketApi(ticketId: string): Promise<Ticket> {
  const updated = await apiFetch<ApiTicket>(
    `/tickets/${encodeURIComponent(ticketId)}/assign`,
    { method: "PATCH" },
  );
  return apiTicketToTicket(updated);
}

/**
 * Mark a ticket resolved by the signed-in admin.
 * Mirrors: PATCH /tickets/{id}/resolve (no body)
 */
export async function resolveTicketApi(ticketId: string): Promise<Ticket> {
  const updated = await apiFetch<ApiTicket>(
    `/tickets/${encodeURIComponent(ticketId)}/resolve`,
    { method: "PATCH" },
  );
  return apiTicketToTicket(updated);
}

/**
 * Set a ticket to any status (Open / In Progress / Resolved / Closed).
 * Mirrors: PATCH /tickets/{id}/status  { status }
 */
export async function setTicketStatusApi(
  ticketId: string,
  status: TicketStatus,
): Promise<Ticket> {
  const updated = await apiFetch<ApiTicket>(
    `/tickets/${encodeURIComponent(ticketId)}/status`,
    { method: "PATCH", body: { status } },
  );
  return apiTicketToTicket(updated);
}

// ===========================================================================
// Knowledge base (admin) - mirrors backend app/api/routes/knowledge.py
// ===========================================================================

// A knowledge document as returned by GET /knowledge (no chunks/embeddings).
export interface KnowledgeDocument {
  id: string;
  title: string;
  source: string;
  status: "pending" | "completed" | "failed";
  error: string | null;
  created_at: string;
  updated_at: string;
}

// The result of ingesting a document (shared by text + file upload).
export interface IngestionResult {
  document_id: string;
  title: string;
  status: "pending" | "completed" | "failed";
  chunk_count: number;
  error: string | null;
}

/**
 * Upload a .docx file to the knowledge base (admin).
 * Mirrors: POST /knowledge/upload  (multipart: file[, title])
 */
export function uploadKnowledgeDocx(
  file: File,
  title?: string,
): Promise<IngestionResult> {
  const form = new FormData();
  form.append("file", file);
  if (title && title.trim()) form.append("title", title.trim());
  return apiFetch<IngestionResult>("/knowledge/upload", {
    method: "POST",
    form,
  });
}

/** List all knowledge documents, newest first (admin). Mirrors: GET /knowledge */
export function listKnowledgeDocuments(): Promise<KnowledgeDocument[]> {
  return apiFetch<KnowledgeDocument[]>("/knowledge");
}

/** Delete a knowledge document and its chunks (admin). Mirrors: DELETE /knowledge/{id} (204) */
export async function deleteKnowledgeDocument(
  documentId: string,
): Promise<void> {
  await apiFetch<void>(`/knowledge/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
}
