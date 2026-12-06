/**
 * Sign-in gate (Next 16's proxy, formerly middleware).
 *
 * Mounts Auth0's /auth/login, /auth/callback and /auth/logout, and keeps the
 * session rolling. It's an optimistic check only: pages without a session go
 * to sign-in, API calls get 401. The real check, including roles, is
 * requireUser() and can() in each route handler.
 *
 * /api/agent/* is excluded: the agent backend calls it with the service
 * token, which those routes check themselves.
 *
 * "/" is excluded too, so its prerendered frame comes straight from the CDN.
 * That frame holds no data. The queue streamed into it checks requireUser()
 * itself (app/page.tsx), and every /api/* call still passes through here, which
 * is also where the Auth0 session keeps rolling.
 *
 * /api/warm is excluded: Vercel's scheduler calls it with CRON_SECRET.
 */
import { NextResponse, type NextRequest } from "next/server";
import { auth0, auth0Configured } from "@/lib/auth0";

export async function proxy(request: NextRequest) {
  // Laptop without Auth0: requireUser() issues the local session instead.
  if (!auth0Configured()) return NextResponse.next();

  const res = await auth0().middleware(request);
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/auth/")) return res;

  const session = await auth0().getSession(request);
  if (session) return res;
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "Sign in to use SOC Buddy" }, { status: 401 });
  const login = new URL("/auth/login", request.nextUrl.origin);
  login.searchParams.set("returnTo", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // `.+` (not `.*`): the root path "/" doesn't match, so the CDN serves it.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|sitemap.xml|robots.txt|api/agent/|api/warm).+)"],
};
