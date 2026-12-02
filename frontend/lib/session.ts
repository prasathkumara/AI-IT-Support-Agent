// Session_Store: keeps the access token and the user's profile in localStorage
// so a page reload does not sign the user out.
//
// Every storage access is wrapped in try/catch because localStorage can be
// unavailable (private mode, blocked cookies) or can throw when it is full.
// When that happens we fall back to a plain in-memory copy, so the user stays
// signed in until the page is closed or reloaded.

import type { AuthUser } from "@/types";

export interface StoredSession {
  token: string;
  user: AuthUser;
}

const SESSION_KEY = "aits.auth.session";
/** Key used by the old simulated login. Removed so a fake session is never trusted. */
const LEGACY_SESSION_KEY = "aits.v3.session";

/** In-memory copy, used when localStorage cannot be read or written. */
let memorySession: StoredSession | null = null;
let legacyKeyRemoved = false;

/** `window` does not exist while Next.js renders on the server. */
function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function removeLegacyKey(storage: Storage): void {
  if (legacyKeyRemoved) return;
  legacyKeyRemoved = true;
  try {
    storage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // Ignore: nothing useful to do if storage refuses the delete.
  }
}

function isAuthUser(value: unknown): value is AuthUser {
  if (typeof value !== "object" || value === null) return false;
  const u = value as Record<string, unknown>;
  return (
    typeof u.id === "string" &&
    typeof u.name === "string" &&
    typeof u.email === "string" &&
    (u.role === "employee" || u.role === "admin")
  );
}

function isStoredSession(value: unknown): value is StoredSession {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return typeof s.token === "string" && s.token !== "" && isAuthUser(s.user);
}

export function loadSession(): StoredSession | null {
  const storage = getStorage();
  if (!storage) return memorySession;
  removeLegacyKey(storage);
  try {
    const raw = storage.getItem(SESSION_KEY);
    if (raw === null) return memorySession;
    const parsed: unknown = JSON.parse(raw);
    if (isStoredSession(parsed)) return parsed;
    // Corrupt or unexpected shape: discard it.
    storage.removeItem(SESSION_KEY);
    return null;
  } catch {
    return memorySession;
  }
}

export function saveSession(session: StoredSession): void {
  memorySession = session;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage unavailable: the in-memory copy keeps the user signed in for now.
  }
}

/** Replace the stored profile (e.g. after GET /auth/me) and keep the token. */
export function updateStoredUser(user: AuthUser): void {
  const current = loadSession();
  if (!current) return;
  saveSession({ token: current.token, user });
}

export function clearSession(): void {
  memorySession = null;
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(SESSION_KEY);
  } catch {
    // Ignore: nothing more we can do.
  }
}

export function getAccessToken(): string | null {
  return loadSession()?.token ?? null;
}
