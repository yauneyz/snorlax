"use client";

import { useEffect, useState } from "react";

/**
 * The search page whose CTA led to the download pages (`?from=<slug>`), read in the browser so
 * those pages can be statically rendered. Only shape-checked here; /api/desktop/download
 * validates it against the real intent-page slugs before recording anything.
 */
export function useDownloadFrom(): string | null {
  const [from, setFrom] = useState<string | null>(null);
  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("from");
    setFrom(value && /^[a-z0-9-]{1,100}$/.test(value) ? value : null);
  }, []);
  return from;
}
