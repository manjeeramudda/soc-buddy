import { connection } from "next/server";
import { ensureSession } from "@/lib/session";

/** Who is using the assistant. Issues the local analyst's session on first call; no sign-in form. */
export async function GET() {
  await connection();
  const s = await ensureSession();
  return Response.json({ analyst: s.analyst });
}
