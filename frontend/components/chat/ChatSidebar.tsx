"use client";

// ChatSidebar — the one sidebar of the AI Support screen (ChatGPT/Claude style).
// It has two views, switched by clicking the logo:
//   "chats"   : New chat button + date-grouped conversation history
//   "modules" : the app's main navigation (Home, AI Support, Create Ticket, My Tickets)
// The bottom (profile menu + urgent-help line) is the same in both views.
// The same component is used as a fixed column on desktop and inside the mobile drawer.
import { ArrowLeft, Headset, PanelLeftClose, SquarePen } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { HistoryPanel } from "@/components/chat/HistoryPanel";
import { LogoMark } from "@/components/illustrations/Logo";
import { isActivePath, navItemsFor } from "@/components/layout/navigation";
import { ProfileMenu } from "@/components/layout/ProfileMenu";
import { useSupport } from "@/context/SupportContext";
import { cn } from "@/lib/utils";

type SidebarView = "chats" | "modules";

interface ChatSidebarProps {
  activeConversationId: string | null;
  disabled: boolean;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  refreshToken: number;
  openError?: string | null;
  /** Collapses the sidebar (desktop) or closes the drawer (mobile). */
  onHide: () => void;
  hideLabel?: string;
  /** Called after navigating to another page, so a drawer can close itself. */
  onNavigate?: () => void;
}

const rowClass =
  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-ink transition-colors hover:bg-slate-200/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300";

export function ChatSidebar({
  activeConversationId,
  disabled,
  onSelect,
  onNewChat,
  refreshToken,
  openError,
  onHide,
  hideLabel = "Hide sidebar",
  onNavigate,
}: ChatSidebarProps) {
  const pathname = usePathname();
  const { user } = useSupport();
  const [view, setView] = useState<SidebarView>("chats");
  const navItems = navItemsFor(user?.role ?? "employee");

  return (
    <div className="flex h-full flex-col bg-slate-50">
      {/* Top row: logo toggles the view, icon button hides the sidebar */}
      <div className="flex items-center justify-between px-2 pb-1 pt-2">
        <button
          type="button"
          onClick={() => setView((v) => (v === "chats" ? "modules" : "chats"))}
          aria-label="Switch between chats and modules"
          aria-pressed={view === "modules"}
          className={cn(
            "flex items-center gap-2 rounded-lg p-1.5 pr-2.5 transition-colors hover:bg-slate-200/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300",
            view === "modules" && "bg-slate-200/60",
          )}
        >
          <LogoMark className="h-7 w-7 rounded-lg" />
          <span className="text-sm font-semibold tracking-tight text-ink">
            AI IT <span className="text-brand-600">Support</span>
          </span>
        </button>
        <button
          type="button"
          onClick={onHide}
          aria-label={hideLabel}
          title={hideLabel}
          className="rounded-lg p-2 text-ink-muted transition-colors hover:bg-slate-200/60 hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
        >
          <PanelLeftClose className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Middle: swaps between the two views */}
      <div className="flex min-h-0 flex-1 flex-col">
        {view === "chats" ? (
          <>
            <div className="px-2 py-2">
              <button type="button" onClick={onNewChat} className={cn(rowClass, "font-medium")}>
                <SquarePen className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                New chat
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <HistoryPanel
                activeConversationId={activeConversationId}
                disabled={disabled}
                onSelect={onSelect}
                refreshToken={refreshToken}
                openError={openError}
              />
            </div>
          </>
        ) : (
          <div className="flex-1 overflow-y-auto px-2 py-2">
            <button type="button" onClick={() => setView("chats")} className={cn(rowClass, "mb-2 text-ink-muted")}>
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to chats
            </button>
            <nav aria-label="Main">
              <ul className="space-y-0.5">
                {navItems.map(({ label, href, icon: Icon, exact }) => {
                  const active = isActivePath(pathname, href, exact);
                  const itemClass = cn(rowClass, active && "bg-slate-200 font-medium");
                  return (
                    <li key={href}>
                      {href === "/ai-support" ? (
                        // Already on this page: just go back to the chats view.
                        <button
                          type="button"
                          onClick={() => setView("chats")}
                          aria-current={active ? "page" : undefined}
                          className={itemClass}
                        >
                          <Icon className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                          {label}
                        </button>
                      ) : (
                        <Link href={href} onClick={onNavigate} aria-current={active ? "page" : undefined} className={itemClass}>
                          <Icon className="h-4 w-4 text-ink-muted" aria-hidden="true" />
                          {label}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>
        )}
      </div>

      {/* Bottom: profile + urgent-help line (both views) */}
      <div className="border-t border-slate-200 px-2 pb-2 pt-2">
        <ProfileMenu variant="sidebar" />
        <p className="mt-1 flex items-center gap-1.5 px-3 py-1 text-xs text-ink-subtle">
          <Headset className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Need urgent help? ext. 4357
        </p>
      </div>
    </div>
  );
}
