"use client";

// useMediaQuery — true while the browser window matches a CSS media query.
//
// New concept: useSyncExternalStore is React's way to read a value that lives
// outside React (here, the browser's matchMedia). React re-renders when the
// subscription fires. The server has no window, so it gets `false`.
import { useSyncExternalStore } from "react";

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mql = window.matchMedia(query);
      mql.addEventListener("change", onChange);
      return () => mql.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
