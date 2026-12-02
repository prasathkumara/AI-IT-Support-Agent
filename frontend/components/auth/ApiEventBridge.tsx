"use client";

// ApiEventBridge connects the plain-TypeScript API client (lib/api.ts) to React.
// The API client cannot use hooks, so this invisible component registers two
// callbacks that it calls on a 401 (session expired) or 403 (not allowed).
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { useSupport } from "@/context/SupportContext";
import { useToast } from "@/context/ToastContext";
import { registerAuthEventHandlers } from "@/lib/api";

export default function ApiEventBridge() {
  const router = useRouter();
  const { authStatus, markSignedOut } = useSupport();
  const { showToast } = useToast();

  // New concept: a ref is a box whose contents can change without re-rendering.
  // The callbacks below are registered once, so they read the LATEST status
  // from this box instead of a stale copy captured at registration time.
  const authStatusRef = useRef(authStatus);
  authStatusRef.current = authStatus;

  useEffect(() => {
    registerAuthEventHandlers({
      onUnauthorized: () => {
        // Only the first 401 while signed in redirects; later ones are no-ops.
        if (authStatusRef.current !== "authenticated") return;
        authStatusRef.current = "unauthenticated";
        markSignedOut();
        router.replace("/login");
      },
      onForbidden: (message: string) => {
        showToast(message, "error");
      },
    });
    return () => registerAuthEventHandlers(null);
  }, [markSignedOut, router, showToast]);

  return null;
}
