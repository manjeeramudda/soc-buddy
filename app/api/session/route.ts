import { connection } from "next/server";
import { auth0Configured } from "@/lib/auth0";
import { handle } from "@/lib/http";
import { can } from "@/lib/roles";
import { requireUser } from "@/lib/session";

/** Who is signed in, their roles, and what they may change. For the header and the chat panel. */
export async function GET() {
  await connection();
  return handle(async () => {
    const u = await requireUser();
    return { analyst: u.analyst, roles: u.roles, canComment: can(u, "comment"), canContain: can(u, "contain"), signedIn: auth0Configured() };
  });
}
