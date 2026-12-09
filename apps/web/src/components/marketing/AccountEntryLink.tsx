"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

/** @supabase/ssr stores the session as `sb-<project-ref>-auth-token`, chunked as `.0`, `.1`… */
const SESSION_COOKIE = /(?:^|;\s*)sb-[^=;]+-auth-token(?:\.\d+)?=/;

/**
 * The marketing site's only door into the authenticated portal. It never talks to Supabase:
 * it just checks whether a session cookie exists, so landing pages stay static and nobody's
 * visit costs an auth round trip unless they click through. A stale cookie is fine — /account
 * goes through the middleware, which refreshes or redirects to login.
 */
export function AccountEntryLink() {
  const [hasSession, setHasSession] = useState(false);

  useEffect(() => {
    setHasSession(SESSION_COOKIE.test(document.cookie));
  }, []);

  return hasSession ? <Link href="/account">My account</Link> : <Link href="/login">Log in</Link>;
}
