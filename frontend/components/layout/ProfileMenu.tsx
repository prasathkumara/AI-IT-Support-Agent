"use client";

// ProfileMenu — avatar button that opens a small menu with the user's details
// and "Sign out". Shared by the app Header and the chat sidebar.
//
//   variant "header"  : compact button (name hidden on very small screens), menu opens downward, right-aligned
//   variant "sidebar" : full-width row showing name + email, menu opens upward
import { ChevronDown, LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { useSupport } from "@/context/SupportContext";
import { cn } from "@/lib/utils";

function roleLabel(role: string): string {
  return role === "admin" ? "Admin" : "Employee";
}

export function ProfileMenu({ variant = "header" }: { variant?: "header" | "sidebar" }) {
  const router = useRouter();
  const { user, logout } = useSupport();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        // Don't let the same Escape also close a surrounding drawer.
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  if (!user) return null;

  const isSidebar = variant === "sidebar";

  return (
    <div ref={containerRef} className={cn("relative", isSidebar && "w-full")}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open profile menu"
        className={cn(
          "flex items-center gap-2 rounded-xl p-1 pr-2 transition-colors",
          isSidebar ? "w-full gap-2.5 p-2 hover:bg-slate-200/60" : "hover:bg-slate-100",
        )}
      >
        <Avatar name={user.name} />
        <span className={cn("min-w-0 text-left leading-tight", isSidebar ? "flex-1" : "hidden sm:block")}>
          <span className="block truncate text-sm font-medium text-ink">{user.name}</span>
          <span className="block truncate text-xs text-ink-subtle">{isSidebar ? user.email : roleLabel(user.role)}</span>
        </span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-ink-subtle transition-transform",
            isSidebar ? (open ? "" : "rotate-180") : cn("hidden sm:block", open && "rotate-180"),
          )}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          className={cn(
            "absolute z-30 w-64 animate-fade-in-up rounded-2xl border border-slate-200 bg-white p-2 shadow-card-hover",
            isSidebar ? "bottom-full left-0 mb-2" : "right-0 mt-2",
          )}
        >
          <div className="flex items-center gap-3 border-b border-slate-100 px-3 pb-3 pt-2">
            <Avatar name={user.name} className="h-10 w-10 text-sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink">{user.name}</p>
              <p className="truncate text-xs text-ink-subtle">{user.email}</p>
              <p className="truncate text-xs font-medium text-brand-700">{roleLabel(user.role)}</p>
            </div>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              logout();
              router.replace("/login");
            }}
            className="mt-1 flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-sm text-rose-600 hover:bg-rose-50"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
