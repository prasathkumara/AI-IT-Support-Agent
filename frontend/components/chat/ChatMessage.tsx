// ChatMessage — one turn in the conversation, plus the typing indicator.
// ChatGPT/Claude style: assistant text is plain on the page background with a
// small avatar; employee messages are a soft rounded bubble on the right.
import { ArrowRight, CheckCircle2, RotateCcw } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { BotAvatar } from "@/components/illustrations/BotAvatar";
import { MarkdownContent } from "./MarkdownContent";
import { cn, formatTime } from "@/lib/utils";
import type { ChatMessage as ChatMessageType } from "@/types";

interface ChatMessageProps {
  message: ChatMessageType;
  /** Kept for API compatibility; user messages no longer show an avatar. */
  userName?: string;
  onSuggestionClick?: (question: string) => void;
  onNewChat?: () => void;
  /** Disables interactive chips/buttons while the assistant is responding. */
  disabled?: boolean;
  /** Extra UI attached under the message (resolution buttons, ticket panel). */
  children?: ReactNode;
}

export function ChatMessage({ message, onSuggestionClick, onNewChat, disabled, children }: ChatMessageProps) {
  const isUser = message.role === "user";
  const isSuccess = message.tone === "success";

  const body = (
    <>
      <div className="flex items-start gap-2 break-words">
        {isSuccess && <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />}
        {/* User text is plain. Assistant text is Markdown from the AI. */}
        {isUser ? (
          <span className="whitespace-pre-line">{message.content}</span>
        ) : (
          <div className="min-w-0 flex-1">
            <MarkdownContent content={message.content} />
          </div>
        )}
      </div>

      {message.steps && message.steps.length > 0 && (
        <ol className="mt-3 space-y-2.5">
          {message.steps.map((step, index) => (
            <li key={index} className="flex gap-3">
              <span className="mt-px inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
                {index + 1}
              </span>
              <span className="pt-0.5">{step}</span>
            </li>
          ))}
        </ol>
      )}

      {(message.link || message.offerNewChat) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {message.link && (
            <Link
              href={message.link.href}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 ring-1 ring-inset ring-brand-200 transition-colors hover:bg-brand-50"
            >
              {message.link.label}
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
          {message.offerNewChat && onNewChat && (
            <button
              type="button"
              onClick={onNewChat}
              disabled={disabled}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-ink ring-1 ring-inset ring-slate-200 transition-colors hover:bg-slate-50 disabled:opacity-60"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Start a new chat
            </button>
          )}
        </div>
      )}
    </>
  );

  // The time stays in the DOM for screen readers and as a hover tooltip, but is
  // not shown, to keep the conversation visually clean.
  const time = (
    <time dateTime={message.createdAt} className="sr-only">
      {isUser ? "You" : "AI Assistant"} at {formatTime(message.createdAt)}
    </time>
  );

  if (isUser) {
    return (
      <div className="flex animate-fade-in-up justify-end" title={formatTime(message.createdAt)}>
        <div className="max-w-[85%] rounded-3xl bg-slate-100 px-4 py-2.5 text-[15px] leading-relaxed text-ink sm:max-w-[75%]">
          {body}
          {time}
        </div>
      </div>
    );
  }

  return (
    <div className="flex animate-fade-in-up gap-3" title={formatTime(message.createdAt)}>
      <BotAvatar className="mt-0.5 h-7 w-7" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div
          className={cn(
            "text-[15px] leading-relaxed text-ink",
            isSuccess && "rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900",
          )}
        >
          {body}
        </div>

        {message.suggestions && message.suggestions.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Suggested questions">
            {message.suggestions.map((question) => (
              <li key={question}>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => onSuggestionClick?.(question)}
                  className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:border-brand-300 hover:bg-brand-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {question}
                </button>
              </li>
            ))}
          </ul>
        )}

        {children}
        {time}
      </div>
    </div>
  );
}

export function TypingIndicator() {
  return (
    <div className="flex animate-fade-in-up gap-3" role="status">
      <BotAvatar className="mt-0.5 h-7 w-7" />
      <div className="flex items-center gap-1 py-3">
        <span className="sr-only">AI assistant is typing</span>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            aria-hidden="true"
            className="h-2 w-2 animate-typing-dot rounded-full bg-slate-400"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </div>
    </div>
  );
}
