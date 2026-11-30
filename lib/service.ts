/**
 * Service-token check for the agent backend's calls into SOC Buddy
 * (/api/agent/*). The token is shared through both .env.local files and never
 * reaches the browser. The /api/agent/* routes are read-only by design: the
 * token can't reach comments or containment.
 */
import "server-only";
import { timingSafeEqual } from "node:crypto";
import { HttpError } from "./sumo";

export function requireServiceToken(req: Request) {
  const token = process.env.AGENT_SERVICE_TOKEN;
  if (!token) throw new HttpError(500, "AGENT_SERVICE_TOKEN must be set in .env.local");
  const want = Buffer.from(`Bearer ${token}`);
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  if (got.length !== want.length || !timingSafeEqual(got, want)) throw new HttpError(401, "Invalid service token");
}
