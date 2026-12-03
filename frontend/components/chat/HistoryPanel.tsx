"use client";

// HistoryPanel â€” list of the user's past conversations. Owns its own fetch
// state; the parent only supplies which chat is active, whether clicks are
// disabled, and a refreshToken to force a refetch.
import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Spinner } from "@/components/ui/Spinner";
import { getConversationHistory, type HistorySummary } from "@/lib/api";
import { cn } from "@/lib/utils";

interface HistoryPanelProps {
  activeConversationId: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  refreshToken: number;
  /** Message from a failed "open conversation" attempt, shown above the list. */
  openError?: string | null;
}

const GROUP_ORDER = ["Today", "Yesterday", "Previous 7 days", "Older"] as const;

// Buckets conversations by the LOCAL calendar day of updated_at. Keeps the
// server's order (newest first) inside each bucket and drops empty buckets.
function groupByDate(items: HistorySummary[]): { label: string; items: HistorySummary[] }[] {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const DAY = 24 * 60 * 60 * 1000;
  const buckets = new Map<string, HistorySummary[]>(GROUP_ORDER.map((l) => [l, []]));
  for (const item of items) {
    const t = new Date(item.updated_at).getTime();
    const label =
      t >= startOfToday ? "Today" : t >= startOfToday - DAY ? "Yesterday" : t >= startOfToday - 7 * DAY ? "Previous 7 days" : "Older";
    buckets.get(label)!.push(item);
  }
  return GROUP_ORDER.map((label) => ({ label, items: buckets.get(label)! })).filter((g) => g.items.length > 0);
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

  const groups = items ? groupByDate(items) : [];

  return (
    <section aria-label="Conversation history" className="flex h-full min-h-0 flex-col">
      {openError && (
        <p role="alert" className="mx-3 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {openError}
        </p>
      )}

      {error && (
        <div role="alert" className="mx-3 mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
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

      {groups.length > 0 && (
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-2">
          {groups.map((group) => (
            <div key={group.label}>
              <h3 className="px-3 pb-1 text-xs font-semibold text-ink-subtle">{group.label}</h3>
              <ul className="space-y-0.5">
                {group.items.map((item) => {
                  const active = item.id === activeConversationId;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-current={active ? "true" : undefined}
                        title={item.title}
                        onClick={() => onSelect(item.id)}
                        className={cn(
                          "block w-full truncate rounded-lg px-3 py-2 text-left text-sm text-ink transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                          active ? "bg-slate-200 font-medium" : "hover:bg-slate-200/60",
                        )}
                      >
                        {item.title}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
