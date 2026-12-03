"use client";

// AuthGuard — client-side route guard driven by `authStatus`:
//   restoring       -> spinner only (we are still asking the server about the token)
//   unauthenticated -> go to /login, spinner only
//   wrong role      -> go to this user's own home page, spinner only
//   otherwise       -> render the children
// Real security is enforced by the backend; this just avoids showing the wrong UI.
// Shared by AppShell and by full-screen layouts (like the chat page) that
// don't use AppShell.
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { Spinner } from "@/components/ui/Spinner";
import { homePathFor, useSupport } from "@/context/SupportContext";
import type { UserRole } from "@/types";

export function AuthGuard({ role, children }: { role: UserRole; children: ReactNode }) {
  const router = useRouter();
  const { authStatus, user } = useSupport();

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

  return <>{children}</>;
}
