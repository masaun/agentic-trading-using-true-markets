"use client";

import { useEffect, useState } from "react";

/** Copies text and reports the outcome for a moment. The clipboard is unavailable on insecure origins. */
export function useCopy() {
  const [state, setState] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!state) return;
    const id = setTimeout(() => setState(null), 1500);
    return () => clearTimeout(id);
  }, [state]);
  const copy = (text: string) =>
    Promise.resolve()
      .then(() => navigator.clipboard.writeText(text))
      .then(() => setState("copied"), () => setState("failed"));
  return { state, copy };
}
