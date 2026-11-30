import { cookies } from "next/headers";
import { connection, type NextRequest } from "next/server";
import { currentSession, encodeSession, SESSION_COOKIE, validAnalyst } from "@/lib/session";

/** Who is signed in (for the chat panel). */
export async function GET() {
  await connection();
  const s = await currentSession();
  return s ? Response.json({ analyst: s.analyst }) : Response.json({ error: "Not signed in" }, { status: 401 });
}

/** Local sign-in: {analyst: "jdoe"} sets the signed session cookie. */
export async function POST(req: NextRequest) {
  const { analyst } = (await req.json().catch(() => ({}))) as { analyst?: unknown };
  if (!validAnalyst(analyst)) {
    return Response.json({ error: "Use 2–32 letters, digits, dots, dashes or underscores, starting with a letter" }, { status: 400 });
  }
  const { value, maxAge } = encodeSession(analyst);
  (await cookies()).set(SESSION_COOKIE, value, { httpOnly: true, sameSite: "strict", path: "/", maxAge });
  return Response.json({ analyst });
}

export async function DELETE() {
  (await cookies()).delete(SESSION_COOKIE);
  return Response.json({ ok: true });
}
