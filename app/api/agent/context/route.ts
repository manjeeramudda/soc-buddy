import type { NextRequest } from "next/server";
import { lookupContext } from "@/lib/context";
import { handle } from "@/lib/http";
import { requireServiceToken } from "@/lib/service";

/** Agent (service token): one read-only company-context lookup. */
export async function POST(req: NextRequest) {
  return handle(async () => {
    requireServiceToken(req);
    const { kind, value } = (await req.json().catch(() => ({}))) as { kind?: string; value?: string };
    return lookupContext(kind, value);
  });
}
