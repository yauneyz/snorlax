import { NextRequest, NextResponse } from "next/server";
import { getUserEntitlement } from "@talysman/billing-server";
import { ENTITLEMENT_GRACE_PERIOD_MS } from "@talysman/product";
import { supabaseMiddleware } from "@/lib/supabase/middleware";
import { classifyPath, isPasswordRecoveryPath } from "@/lib/auth/route-classification";
import {
  createEntitlementGraceCookie,
  ENTITLEMENT_GRACE_COOKIE,
  entitlementGraceCookieIsValid,
} from "@/lib/auth/entitlement-grace";
import {
  ANALYTICS_ANON_COOKIE,
  ANALYTICS_ANON_MAX_AGE_SECONDS,
  mintAnonId,
  parseAnonId,
} from "@/lib/analytics/anon-id";

function setAnonCookie(response: NextResponse, anonId: string): NextResponse {
  response.cookies.set(ANALYTICS_ANON_COOKIE, anonId, {
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: ANALYTICS_ANON_MAX_AGE_SECONDS,
  });
  return response;
}

function anonIdOnly(request: NextRequest): NextResponse {
  const existing = parseAnonId(request.cookies.get(ANALYTICS_ANON_COOKIE)?.value);
  if (existing) return NextResponse.next();

  const anonId = mintAnonId();
  // Forward the minted value to the route as well as the browser. This keeps a person's
  // very first request — often the high-integrity download redirect — attributable.
  const headers = new Headers(request.headers);
  const cookie = headers.get("cookie");
  headers.set("cookie", `${cookie ? `${cookie}; ` : ""}${ANALYTICS_ANON_COOKIE}=${anonId}`);
  return setAnonCookie(NextResponse.next({ request: { headers } }), anonId);
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const kind = classifyPath(pathname);

  // Assets skip entirely. API handlers do their own auth, but analytics and download API
  // requests still need the anonymous identity without paying for entitlement round trips.
  // Marketing pages are the same: they are statically rendered (the header resolves the
  // signed-in state in the browser), so a Supabase round trip here would buy nothing and
  // was the bulk of the project's Active CPU — every crawler hit paid for it.
  if (kind === "asset") return NextResponse.next();
  if (kind === "api" || kind === "marketing") return anonIdOnly(request);

  const anonId =
    parseAnonId(request.cookies.get(ANALYTICS_ANON_COOKIE)?.value) ?? mintAnonId();
  const shouldSetAnonId = !parseAnonId(request.cookies.get(ANALYTICS_ANON_COOKIE)?.value);

  const { client, response } = supabaseMiddleware(request);
  const {
    data: { user },
  } = await client.auth.getUser();

  let subscribed = false;
  let graceCookie: string | null | undefined;
  // Only app routes gate on entitlement; auth pages just need to know whether a session exists.
  if (kind !== "app") {
    // Leave the grace cookie alone.
  } else if (user) {
    const existingGrace = request.cookies.get(ENTITLEMENT_GRACE_COOKIE)?.value;
    try {
      const entitlement = await getUserEntitlement({ db: client, userId: user.id });
      subscribed = entitlement.active;
      graceCookie = subscribed
        ? createEntitlementGraceCookie(
            user.id,
            entitlement.fetchedAt ?? new Date().toISOString(),
          )
        : null;
    } catch {
      // A read outage is the same uncertainty as desktop being offline. A valid prior
      // verification keeps working; the first unavailable read starts one bounded lease.
      subscribed =
        entitlementGraceCookieIsValid(existingGrace, user.id) || existingGrace === undefined;
      if (subscribed && existingGrace === undefined) {
        graceCookie = createEntitlementGraceCookie(user.id, new Date().toISOString());
      } else if (existingGrace !== undefined) {
        // Preserve the original signed timestamp (including after it expires) so the
        // browser does not discard the marker and accidentally start a second lease.
        graceCookie = existingGrace;
      }
    }
  } else {
    graceCookie = null;
  }

  const finish = (result: NextResponse) => {
    if (shouldSetAnonId) setAnonCookie(result, anonId);
    if (graceCookie === null) {
      result.cookies.delete(ENTITLEMENT_GRACE_COOKIE);
    } else if (graceCookie) {
      result.cookies.set(ENTITLEMENT_GRACE_COOKIE, graceCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/",
        // Keep the signed timestamp around after expiry so an outage cannot start
        // a fresh lease merely because the browser discarded the cookie.
        maxAge: Math.ceil(ENTITLEMENT_GRACE_PERIOD_MS / 1000) + 7 * 24 * 60 * 60,
      });
    }
    return result;
  };

  const redirectTo = (to: string) => {
    const url = request.nextUrl.clone();
    url.pathname = to;
    url.search = "";
    return finish(NextResponse.redirect(url));
  };

  if (kind === "app") {
    if (!user) {
      const url = request.nextUrl.clone();
      url.pathname = "/login";
      url.search = `?next=${encodeURIComponent(pathname)}`;
      return finish(NextResponse.redirect(url));
    }
    if (pathname.startsWith("/app") && !subscribed) return redirectTo("/pricing");
    return finish(response());
  }

  if (kind === "auth") {
    // A valid recovery code creates a session before the user sets the new password. Do not
    // redirect that session away from the form it still needs to complete.
    if (user && !isPasswordRecoveryPath(pathname)) return redirectTo("/app");
    return finish(response());
  }

  return finish(response());
}

export const config = {
  runtime: "nodejs",
  matcher: [
    // Everything except Next internals, the webhook (raw body), and the auth
    // callback (must run before auth state exists).
    "/((?!_next/static|_next/image|favicon.ico|og-default.png|api/stripe/webhook|api/auth/callback).*)",
  ],
};
