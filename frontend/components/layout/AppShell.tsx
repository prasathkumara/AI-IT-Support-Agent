"use client";

// AppShell — the signed-in frame (sidebar + header + page content).
//
// It also acts as a client-side route guard driven by `authStatus`:
//   restoring       -> spinner only (we are still asking the server about the token)
//   unauthenticated -> go to /login, spinner only
//   wrong role      -> go to this user's own home page, spinner only
//   otherwise       -> render the shell
// Real security is enforced by the backend; this just avoids showing the wrong UI.
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { Spinner } from "@/components/ui/Spinner";
import { homePathFor, useSupport } from "@/context/SupportContext";
import type { UserRole } from "@/types";

import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

export function AppShell({ role, children }: { role: UserRole; children: ReactNode }) {
  const router = useRouter();
  const { authStatus, user } = useSupport();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

  const roleMismatch = authStatus === "authenticated" && user !== null && user.role !== role;

  // Redirects are side effects, so they live in useEffect, not in render.
  useEffect(() => {
    if (authStatus === "unauthenticated") router.replace("/login");
    else if (roleMismatch && user) router.replace(homePathFor(user.role));
  }, [authStatus, roleMismatch, user, router]);

  if (authStatus !== "authenticated" || !user || roleMismatch) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Loading your workspace" />
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar mobileOpen={mobileNavOpen} onClose={closeMobileNav} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Header onMenuClick={() => setMobileNavOpen(true)} />
        <main id="main" className="flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {children}
        </main>
      </div>
    </div>
  );
}
