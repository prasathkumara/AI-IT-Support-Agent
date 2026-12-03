"use client";

// Header — top bar with the mobile menu button, a search/ask box, the
// notifications shortcut and the profile menu.
//
// For employees the search box doubles as an "ask the AI" entry point:
// submitting it opens AI Support with the text as the first question. For the
// IT admin it searches all tickets instead.
import { Menu, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useSupport } from "@/context/SupportContext";
import { ProfileMenu } from "./ProfileMenu";

export function Header({ onMenuClick }: { onMenuClick: () => void }) {
  const router = useRouter();
  const { user } = useSupport();
  const isAdmin = user?.role === "admin";
  const [query, setQuery] = useState("");

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const q = query.trim();
    if (!q) return;
    setQuery("");
    const target = isAdmin ? "/admin/tickets" : "/ai-support";
    router.push(`${target}?q=${encodeURIComponent(q)}`);
  }

  return (
    <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/85 backdrop-blur">
      <div className="flex h-16 items-center gap-2 px-4 sm:gap-3 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={onMenuClick}
          className="rounded-xl p-2 text-ink-muted hover:bg-slate-100 md:hidden"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" aria-hidden="true" />
        </button>

        <form role="search" onSubmit={handleSearch} className="min-w-0 flex-1 md:max-w-md">
          <label htmlFor="global-search" className="sr-only">
            {isAdmin ? "Search all tickets" : "Search or ask the AI a question"}
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-subtle" aria-hidden="true" />
            <input
              id="global-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={isAdmin ? "Search tickets by ID, subject or employee…" : "Search or ask a question…"}
              className="h-10 w-full rounded-xl border border-slate-200 bg-surface pl-10 pr-3 text-sm text-ink placeholder:text-ink-subtle transition-colors focus:border-brand-500 focus:bg-white focus:outline-none focus:ring-4 focus:ring-brand-100"
            />
          </div>
        </form>

        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <ProfileMenu />
        </div>
      </div>
    </header>
  );
}
