"use client";

// HistoryPanel — list of the user's past conversations. Owns its own fetch
// state; the parent only supplies which chat is active, whether clicks are
// disabled, and a refreshToken to force a refetch.
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Spinner } from "@/components/ui/Spinner";
import { getConversationHistory, type HistorySummary } from "@/lib/api";
import { cn, formatRelative } from "@/lib/utils";

interface HistoryPanelProps {
  activeConversationId: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  refreshToken: number;
  /** Message from a failed "open conversation" attempt, shown above the list. */
  openError?: string | null;
}

export function HistoryPanel({
  activeConversationId,
  disabled,
  onSelect,
  refreshToken,
  openError = null,
}: HistoryPanelProps) {
  // null = nothing loaded successfully yet (so a spinner is the right first view).
  const [items, setItems] = useState<HistorySummary[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Each fetch gets a number; only the newest one may update state.
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const myId = ++requestId.current;
    setLoading(true);
    setError(null);
    try {
      const data = await getConversationHistory();
      if (myId !== requestId.current) return; // stale response, ignore
      setItems(data);
    } catch (err) {
      if (myId !== requestId.current) return;
      setError(err instanceof Error && err.message ? err.message : "Could not load conversation history.");
    } finally {
      if (myId === requestId.current) setLoading(false);
    }
  }, []);

  // Runs on mount and every time refreshToken changes.
  useEffect(() => {
    void load();
    return () => {
      // Invalidate in-flight requests on unmount / before the next run.
      requestId.current++;
    };
  }, [load, refreshToken]);

  const firstLoad = items === null && loading;

  return (
    <section aria-label="Conversation history" className="flex h-full flex-col">
      <h2 className="px-4 pb-2 pt-4 text-sm font-semibold text-ink">History</h2>

      {openError && (
        <p role="alert" className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {openError}
        </p>
      )}

      {error && (
        <div role="alert" className="mx-4 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          <p>{error}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void load()} disabled={loading}>
            Retry
          </Button>
        </div>
      )}

      {firstLoad && (
        <div className="flex justify-center py-8">
          <Spinner label="Loading conversation history" />
        </div>
      )}

      {items !== null && items.length === 0 && !error && (
        <EmptyState
          title="No previous conversations yet"
          description="Your past chats will appear here once you start one."
        />
      )}

      {items !== null && items.length > 0 && (
        <ul className="flex-1 space-y-1 overflow-y-auto px-2 pb-2">
          {items.map((item) => {
            const active = item.id === activeConversationId;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={disabled}
                  aria-current={active ? "true" : undefined}
                  onClick={() => onSelect(item.id)}
                  className={cn(
                    "w-full rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                    active
                      ? "border-brand-300 bg-brand-50"
                      : "border-transparent hover:border-brand-200 hover:bg-slate-50",
                  )}
                >
                  <span className="block truncate text-sm font-medium text-ink">{item.title}</span>
                  <span className="mt-0.5 block truncate text-xs text-ink-muted">{item.preview}</span>
                  <span className="mt-1 block text-xs text-ink-subtle">
                    {item.message_count} {item.message_count === 1 ? "message" : "messages"} ·{" "}
                    {formatRelative(item.updated_at)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
