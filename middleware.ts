import { createServerClient } from "@supabase/ssr";
import { NextRequest, NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";
import { endIfExpired } from "./lib/auth/session-guard";
import { isSessionExpired } from "./lib/auth/session-limit";
import { routing } from "./i18n/routing";

const intl = createMiddleware(routing);

/** Pages that work without signing in: the login form, the magic-link landing page, an accountant's month link. */
const PUBLIC = new Set(["login", "auth", "share"]);

export default async function middleware(req: NextRequest) {
  // Language: the one the person picked before (cookie), otherwise Japanese — not the browser's language.
  // next-intl only offers both or neither, so the Accept-Language header is dropped before it looks.
  const headers = new Headers(req.headers);
  headers.delete("accept-language");
  const res = intl(new NextRequest(req, { headers }));

  const [, locale, section] = req.nextUrl.pathname.split("/");
  const localized = (routing.locales as readonly string[]).includes(locale);
  // The example attendance page exists only for local development. Production keeps it behind sign-in,
  // and the page itself answers 404 there.
  const devPreview = process.env.NODE_ENV !== "production" && section === "dev";
  if (!localized || PUBLIC.has(section ?? "") || devPreview) return res;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return res;

  // Refresh the session cookie on every page request (Supabase SSR pattern)
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => req.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value, options } of list) res.cookies.set(name, value, options);
      },
    },
  });

  // In-app Link prefetches and RSC tab transitions carry no server DB data (every screen reads through RLS in the
  // browser): when a non-expiring session cookie is already present, skip the remote Auth round-trip so menu clicks
  // respond immediately. Full page loads and tokens near expiry still verify and refresh with Supabase Auth below.
  const isRsc = req.headers.get("rsc") === "1" || req.headers.has("next-router-prefetch");
  if (isRsc) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session && !isSessionExpired(session.access_token) && (session.expires_at ?? 0) * 1000 - Date.now() > 60_000) {
      return res;
    }
  }

  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  const toLogin = (reason?: "removed" | "expired") => {
    const to = new URL(`/${locale}/login`, req.url);
    to.searchParams.set("next", req.nextUrl.pathname + req.nextUrl.search);
    if (reason) to.searchParams.set(reason, "1");
    const redirect = NextResponse.redirect(to);
    for (const c of res.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  };

  // An admin removed this person (their login is banned): the login page says so
  if (!user) return toLogin(authError?.code === "user_banned" ? "removed" : undefined);
  // Signed in on this device longer ago than the limit (12 hours): sign out, the login page says why
  if (await endIfExpired(supabase)) return toLogin("expired");
  return res;
}

export const config = {
  // Skip API routes, Next internals and static files
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
