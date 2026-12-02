"use client";

// /ai-support — the chatbot and troubleshooting page.
//
// Query parameters start a conversation automatically:
//   ?topic=vpn   → sends that topic's starter question (from dashboard cards)
//   ?q=...       → sends the text as typed (from the header search box)
// After the question is sent the URL is cleaned up so a refresh doesn't resend it.
import { Headset, History, Lightbulb, X } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

import { ChatWindow } from "@/components/chat/ChatWindow";
import { HistoryPanel } from "@/components/chat/HistoryPanel";
import { topicIcons } from "@/components/illustrations/TopicIcons";
import { PageHeading } from "@/components/ui/PageHeading";
import { Spinner } from "@/components/ui/Spinner";
import { useSupport } from "@/context/SupportContext";
import { troubleshootingScenarios } from "@/data/mock-ai-responses";
import { useSupportChat } from "@/hooks/useSupportChat";
import { findScenario } from "@/lib/mock-ai";
import type { TopicId } from "@/types";

function isTopicId(value: string | null): value is TopicId {
  return troubleshootingScenarios.some((s) => s.id === value);
}

function TopicsPanel() {
  return (
    <aside className="hidden w-72 shrink-0 space-y-4 xl:block">
      <section className="card p-4" aria-labelledby="ai-topics-heading">
        <h2 id="ai-topics-heading" className="text-sm font-semibold text-ink">
          Common topics
        </h2>
        <ul className="mt-3 space-y-1">
          {troubleshootingScenarios.map((topic) => {
            const Icon = topicIcons[topic.id];
            return (
              <li key={topic.id}>
                <Link
                  href={`/ai-support?topic=${topic.id}`}
                  scroll={false}
                  className="flex items-center gap-3 rounded-xl p-2 transition-colors hover:bg-brand-50"
                >
                  <Icon className="h-9 w-9" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink">{topic.label}</span>
                    <span className="block truncate text-xs text-ink-muted">{topic.summary}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="card p-4">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
          <Lightbulb className="h-4 w-4 text-amber-500" aria-hidden="true" />
          Tips for faster help
        </h2>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-ink-muted">
          <li>Mention the app or device that&apos;s affected.</li>
          <li>Include any error message you see.</li>
          <li>Say what you&apos;ve already tried.</li>
        </ul>
      </section>

      <section className="rounded-2xl bg-gradient-to-br from-brand-600 to-brand-500 p-4 text-white">
        <Headset className="h-5 w-5" aria-hidden="true" />
        <p className="mt-2 text-sm font-semibold">Prefer a human?</p>
        <p className="mt-1 text-xs leading-relaxed text-white/85">
          If the AI can&apos;t fix it, answer &ldquo;No, still an issue&rdquo; and we&apos;ll draft a ticket for the IT team.
        </p>
      </section>
    </aside>
  );
}

function AISupportContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useSupport();
  // Single source of truth for the conversation; passed down to ChatWindow.
  // Must be called before the early return below (Rules of Hooks).
  const chat = useSupportChat();

  const topic = searchParams.get("topic");
  const query = searchParams.get("q")?.trim();
  const initialQuestion = isTopicId(topic) ? findScenario(topic)?.starterQuestion : query || undefined;

  const clearQuery = useCallback(() => {
    router.replace("/ai-support", { scroll: false });
  }, [router]);

  // Extra refetch trigger for the history list: bumped on "New chat" and
  // after a 404 on open (the conversation no longer exists).
  const [refreshCounter, setRefreshCounter] = useState(0);
  const [openError, setOpenError] = useState<string | null>(null);

  // Mobile (<1024px) history drawer, same pattern as Sidebar's mobile drawer.
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  // Let Escape close the drawer (only listens while it is open).
  useEffect(() => {
    if (!mobileHistoryOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMobileHistoryOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileHistoryOpen]);

  async function handleSelect(id: string) {
    const result = await chat.openConversation(id);
    if (result.ok) {
      setOpenError(null);
      return;
    }
    const status = result.status;
    setOpenError(
      status
        ? `Could not open that conversation (HTTP ${status}).`
        : "Could not open that conversation. Please try again.",
    );
    if (status === 404) setRefreshCounter((n) => n + 1);
  }

  // ChatWindow owns the "New chat" button and calls chat.newChat. Wrapping it
  // here lets the page react to it without touching ChatWindow.
  const chatWithHistory = {
    ...chat,
    newChat: () => {
      chat.newChat();
      setOpenError(null);
      setRefreshCounter((n) => n + 1);
    },
  };

  if (!user) return null;

  return (
    <div className="mx-auto flex max-w-7xl gap-6">
      <div className="min-w-0 flex-1 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <PageHeading title="AI Support" subtitle="Ask anything about your IT issue. We'll help you find a solution." />
          <button
            type="button"
            onClick={() => setMobileHistoryOpen(true)}
            className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-ink hover:bg-brand-50 lg:hidden"
          >
            <History className="h-4 w-4" aria-hidden="true" />
            History
          </button>
        </div>
        <ChatWindow chat={chatWithHistory} userName={user.name} initialQuestion={initialQuestion} onInitialQuestionHandled={clearQuery} />
      </div>
      <aside className="card hidden max-h-[calc(100vh-10rem)] w-72 shrink-0 self-start overflow-hidden lg:block">
        <HistoryPanel
          activeConversationId={chat.activeConversationId}
          disabled={chat.isTyping || chat.isCreatingTicket}
          onSelect={(id) => void handleSelect(id)}
          refreshToken={chat.replyCount + refreshCounter}
          openError={openError}
        />
      </aside>
      <TopicsPanel />

      {/* Mobile drawer: mounted only while open, so no second list request when closed. */}
      {mobileHistoryOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div
            className="absolute inset-0 bg-ink/30 backdrop-blur-[2px]"
            onClick={() => setMobileHistoryOpen(false)}
            data-testid="history-backdrop"
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Conversation history"
            className="absolute inset-y-0 left-0 flex w-80 max-w-[85vw] flex-col bg-white shadow-xl"
          >
            <div className="flex justify-end px-2 pt-2">
              <button
                type="button"
                onClick={() => setMobileHistoryOpen(false)}
                className="rounded-lg p-2 text-ink-muted hover:bg-slate-100"
                aria-label="Close history"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-hidden">
              <HistoryPanel
                activeConversationId={chat.activeConversationId}
                disabled={chat.isTyping || chat.isCreatingTicket}
                onSelect={(id) => {
                  setMobileHistoryOpen(false);
                  void handleSelect(id);
                }}
                refreshToken={chat.replyCount + refreshCounter}
                openError={openError}
              />
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default function AISupportPage() {
  // useSearchParams() must sit inside a Suspense boundary in the App Router.
  return (
    <Suspense
      fallback={
        <div className="flex justify-center py-20">
          <Spinner label="Loading AI Support" />
        </div>
      }
    >
      <AISupportContent />
    </Suspense>
  );
}
