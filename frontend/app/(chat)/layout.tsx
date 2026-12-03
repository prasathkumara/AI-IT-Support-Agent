// Layout for the full-screen chat route group.
//
// New concept: route groups. (chat) adds nothing to the URL, so
// app/(chat)/ai-support/page.tsx is still served at /ai-support. A group lets
// this page use a different layout from the other employee pages: here there is
// no AppShell (no Header, no app Sidebar), only the auth + role guard.
import type { ReactNode } from "react";

import { AuthGuard } from "@/components/layout/AuthGuard";

export default function ChatLayout({ children }: { children: ReactNode }) {
  return <AuthGuard role="employee">{children}</AuthGuard>;
}
