/**
 * Analyst session for the chat: an HMAC-signed, httpOnly cookie holding the
 * analyst's name and an expiry. /api/chat refuses requests without a valid one.
 *
 * requireUser() is the one identity source for every browser route:
 *  - Auth0 configured (AUTH0_DOMAIN): the signed-in user's email and roles
 *    from the Auth0 session. No session means 401.
 *  - Laptop, no Auth0: the silent local session below, with both roles,
 *    since the analyst owns the machine (SOC_ANALYST, or the OS user).
 *  - Hosted (SOC_HOSTED=1) without Auth0: refused with 500, so a hosted
 *    deployment can never run open.
 *
 * DECISION: identity only ever comes from the server-side session, never
 * from the request body or a header the browser can set.
 */
import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { userInfo } from "node:os";
import { cookies } from "next/headers";
import { auth0, auth0Configured, ROLES_CLAIM } from "./auth0";
import { hosted } from "./mode";
import { toRoles, type User } from "./roles";
import { HttpError } from "./sumo";

export const SESSION_COOKIE = "socbuddy_session";
const TTL_S = 12 * 60 * 60; // one shift

export type Session = { analyst: string; exp: number };

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET (32+ chars) must be set in .env.local");
  return s;
}

const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

/** A local username, or a signed-in user's email. */
export const validAnalyst = (name: unknown): name is string =>
  typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9._+@-]{1,63}$/.test(name);

export function encodeSession(analyst: string): { value: string; maxAge: number } {
  const payload = Buffer.from(JSON.stringify({ analyst, exp: Math.floor(Date.now() / 1000) + TTL_S })).toString("base64url");
  return { value: `${payload}.${sign(payload)}`, maxAge: TTL_S };
}

export function decodeSession(value: string | undefined): Session | null {
  if (!value) return null;
  const [payload, sig] = value.split(".");
  if (!payload || !sig) return null;
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString()) as Session;
    if (!validAnalyst(s.analyst) || typeof s.exp !== "number" || s.exp * 1000 < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export async function currentSession(): Promise<Session | null> {
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}

/** The analyst using this machine: SOC_ANALYST from .env.local, else the OS username. */
function localAnalyst(): string {
  const fromEnv = process.env.SOC_ANALYST?.trim();
  if (validAnalyst(fromEnv)) return fromEnv;
  let os = "analyst";
  try {
    os = userInfo().username;
  } catch {
    // no OS user (containers); keep the default
  }
  return validAnalyst(os) ? os : "analyst";
}

/** The current session, issuing one for the local analyst if there's none yet. Route handlers only. */
export async function ensureSession(): Promise<Session> {
  const existing = await currentSession();
  if (existing) return existing;
  const analyst = localAnalyst();
  const { value, maxAge } = encodeSession(analyst);
  (await cookies()).set(SESSION_COOKIE, value, { httpOnly: true, sameSite: "strict", path: "/", maxAge });
  return { analyst, exp: Math.floor(Date.now() / 1000) + maxAge };
}

/**
 * The signed-in user, for route handlers. Throws HttpError 401 without a
 * session, and 500 on a hosted deployment with no sign-in configured.
 */
export async function requireUser(): Promise<User> {
  if (auth0Configured()) {
    const session = await auth0().getSession();
    const email = session?.user.email;
    if (!session || !validAnalyst(email)) throw new HttpError(401, "Sign in to use SOC Buddy");
    return { analyst: email.toLowerCase(), roles: toRoles(session.user[ROLES_CLAIM]) };
  }
  if (hosted()) throw new HttpError(500, "Sign-in isn't configured on this deployment (set the AUTH0_* variables)");
  const s = await ensureSession();
  return { analyst: s.analyst, roles: ["analyst", "responder"] };
}
