"use client";

// /ai-support â€” the chatbot and troubleshooting page.
//
// Query parameters start a conversation automatically:
//   ?topic=vpn   â†’ sends that topic's starter question (from dashboard cards)
//   ?q=...       â†’ sends the text as typed (from the header search box)
// After the question is sent the URL is cleaned up so a refresh doesn't resend it.
import { Menu, PanelLeftOpen, SquarePen } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";

import { ChatWindow } from "@/components/chat/ChatWindow";
import { ChatSidebar } from "@/components/chat/ChatSidebar";
import { Spinner } from "@/components/ui/Spinner";
import { useSupport } from "@/context/SupportContext";
import { troubleshootingScenarios } from "@/data/mock-ai-responses";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useSupportChat } from "@/hooks/useSupportChat";
import { findScenario } from "@/lib/mock-ai";
import type { TopicId } from "@/types";

function isTopicId(value: string | null): value is TopicId {
  return troubleshootingScenarios.some((s) => s.id === value);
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

  // Desktop (>=1024px): sidebar is a fixed column. Below that it is a drawer
  // mounted only while open, so just one HistoryPanel exists at any width.
  const isDesktop = useMediaQuery("(min-width: 1024px)");
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Desktop only: "Hide sidebar" collapses the column completely. Not persisted.
  const [sidebarOpen, setSidebarOpen] = useState(true);

  // Let Escape close the drawer (only listens while it is open).
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);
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

  const sidebarProps = {
    activeConversationId: chat.activeConversationId,
    disabled: chat.isTyping || chat.isCreatingTicket,
    refreshToken: chat.replyCount + refreshCounter,
    openError,
  };

  // The page is exactly one viewport tall (h-dvh) and never scrolls itself;
  // only the message list inside ChatWindow scrolls.
  return (
    <div className="flex h-dvh overflow-hidden bg-white">
      {isDesktop && sidebarOpen && (
        <aside className="w-64 shrink-0 border-r border-slate-200 xl:w-72">
          <ChatSidebar
            {...sidebarProps}
            onSelect={(id) => void handleSelect(id)}
            onNewChat={chatWithHistory.newChat}
            onHide={() => setSidebarOpen(false)}
          />
        </aside>
      )}

      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Desktop, sidebar hidden: small button to bring it back */}
        {isDesktop && !sidebarOpen && (
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            aria-label="Show sidebar"
            title="Show sidebar"
            className="absolute left-3 top-3 z-10 rounded-lg p-2 text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
          >
            <PanelLeftOpen className="h-5 w-5" aria-hidden="true" />
          </button>
        )}

        {/* Mobile: slim top bar */}
        {!isDesktop && (
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-slate-200 px-2">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open sidebar"
              className="rounded-lg p-2 text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={chatWithHistory.newChat}
              aria-label="New chat"
              className="rounded-lg p-2 text-ink-muted transition-colors hover:bg-slate-100 hover:text-ink"
            >
              <SquarePen className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="min-h-0 flex-1">
          <ChatWindow chat={chatWithHistory} userName={user.name} initialQuestion={initialQuestion} onInitialQuestionHandled={clearQuery} />
        </div>
      </div>

      {!isDesktop && drawerOpen && (
        <div className="fixed inset-0 z-40">
          <div className="absolute inset-0 animate-fade-in-up bg-ink/30 backdrop-blur-[2px]" onClick={() => setDrawerOpen(false)} data-testid="history-backdrop" />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Conversation history"
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] shadow-xl"
          >
            <ChatSidebar
              {...sidebarProps}
              onSelect={(id) => {
                setDrawerOpen(false);
                void handleSelect(id);
              }}
              onNewChat={() => {
                setDrawerOpen(false);
                chatWithHistory.newChat();
              }}
              onHide={() => setDrawerOpen(false)}
              hideLabel="Close sidebar"
              onNavigate={() => setDrawerOpen(false)}
            />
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


