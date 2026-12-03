"use client";

// AppShell — the signed-in frame (sidebar + header + page content).
// The auth/role guard lives in AuthGuard so other layouts can reuse it.
import { useCallback, useState, type ReactNode } from "react";

import type { UserRole } from "@/types";

import { AuthGuard } from "./AuthGuard";
import { Header } from "./Header";
import { Sidebar } from "./Sidebar";

export function AppShell({ role, children }: { role: UserRole; children: ReactNode }) {
  return (
    <AuthGuard role={role}>
      <ShellFrame>{children}</ShellFrame>
    </AuthGuard>
  );
}

function ShellFrame({ children }: { children: ReactNode }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);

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
