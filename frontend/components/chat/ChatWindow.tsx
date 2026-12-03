"use client";

// ChatWindow — the AI Support conversation, ChatGPT/Claude style: a borderless
// full-height column with a centered message list, an empty-state welcome for
// new chats, and the input pinned at the bottom.
// Conversation logic lives in hooks/useSupportChat.ts.
import { useEffect, useRef } from "react";

import { BotAvatar } from "@/components/illustrations/BotAvatar";
import type { useSupportChat } from "@/hooks/useSupportChat";

import { ChatInput, type ChatInputHandle } from "./ChatInput";
import { ChatMessage, TypingIndicator } from "./ChatMessage";
import { CreateTicketConfirmation } from "./CreateTicketConfirmation";
import { ResolutionActions } from "./ResolutionActions";

interface ChatWindowProps {
  /** The conversation state/actions. Owned by the page so siblings (e.g. the sidebar) can share it. */
  chat: ReturnType<typeof useSupportChat>;
  userName: string;
  /** A question to send automatically (from a topic card or the header search). */
  initialQuestion?: string;
  onInitialQuestionHandled?: () => void;
}

export function ChatWindow({ chat, userName, initialQuestion, onInitialQuestionHandled }: ChatWindowProps) {
  const { messages, phase, isTyping, draft, isCreatingTicket, sendMessage } = chat;
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<ChatInputHandle>(null);
  const handledQuestion = useRef<string | null>(null);

  // Auto-send the initial question exactly once per distinct value. The ref
  // also protects against React Strict Mode running effects twice in dev.
  useEffect(() => {
    if (!initialQuestion) {
      handledQuestion.current = null;
      return;
    }
    if (handledQuestion.current === initialQuestion) return;
    handledQuestion.current = initialQuestion;
    sendMessage(initialQuestion);
    onInitialQuestionHandled?.();
  }, [initialQuestion, onInitialQuestionHandled, sendMessage]);

  // Keep the newest message in view.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  }, [messages, isTyping, phase, draft]);

  const lastIndex = messages.length - 1;
  const busy = isTyping || isCreatingTicket;

  // A brand-new chat holds only the hook's greeting message (the one that
  // carries the example questions). A loaded conversation has no greeting.
  const isEmpty =
    messages.length === 1 &&
    messages[0].role === "assistant" &&
    !!messages[0].suggestions?.length &&
    !isTyping;
  const examples = isEmpty ? (messages[0].suggestions ?? []) : [];
  const firstName = userName.trim().split(/\s+/)[0];

  function handleNewChat() {
    chat.newChat();
    inputRef.current?.focus();
  }

  return (
    <section aria-label="Conversation with the AI assistant" className="flex h-full min-h-0 flex-col bg-white">
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
        className="flex-1 overflow-y-auto"
      >
        {isEmpty ? (
          <div className="mx-auto flex min-h-full w-full max-w-3xl flex-col items-center justify-center px-4 py-10 text-center">
            <BotAvatar className="h-12 w-12" />
            <p className="mt-4 text-sm text-ink-muted">{firstName ? `Hi ${firstName}, I'm your AI IT assistant.` : "Hi, I'm your AI IT assistant."}</p>
            <h2 className="mt-1 text-2xl font-semibold text-ink sm:text-3xl">How can I help you today?</h2>
            <ul aria-label="Suggested questions" className="mt-8 grid w-full gap-3 sm:grid-cols-2">
              {examples.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => sendMessage(question)}
                    className="h-full w-full rounded-2xl border border-slate-200 bg-white p-4 text-left text-sm text-ink transition-colors hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-6">
            {messages.map((message, index) => {
              const isLast = index === lastIndex;
              return (
                <ChatMessage
                  key={message.id}
                  message={message}
                  userName={userName}
                  disabled={busy}
                  onSuggestionClick={sendMessage}
                  onNewChat={handleNewChat}
                >
                  {isLast && !isTyping && phase === "awaiting-resolution" && (
                    <ResolutionActions onResolved={chat.markResolved} onNotResolved={chat.markNotResolved} disabled={busy} />
                  )}
                  {isLast && phase === "confirming-ticket" && draft && (
                    <CreateTicketConfirmation
                      draft={draft}
                      onConfirm={chat.confirmTicket}
                      onCancel={chat.cancelTicket}
                      submitting={isCreatingTicket}
                    />
                  )}
                </ChatMessage>
              );
            })}
            {isTyping && <TypingIndicator />}
          </div>
        )}
      </div>

      <div className="shrink-0 bg-white px-4 pb-3 pt-2">
        <div className="mx-auto w-full max-w-3xl">
          <ChatInput
            ref={inputRef}
            onSend={sendMessage}
            disabled={busy}
            placeholder={phase === "confirming-ticket" ? "Or describe a different issue…" : "Describe your IT issue…"}
          />
          <p className="mt-2 text-center text-[11px] text-ink-subtle">
            Press Enter to send · Shift + Enter for a new line
          </p>
        </div>
      </div>
    </section>
  );
}
