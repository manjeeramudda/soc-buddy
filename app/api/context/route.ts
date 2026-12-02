import type { NextRequest } from "next/server";
import { lookupContext } from "@/lib/context";
import { handle } from "@/lib/http";
import { requireUser } from "@/lib/session";

/** One company-context lookup through the customer's soc-enrichment Lambda. */
export async function POST(req: NextRequest) {
  const { kind, value } = (await req.json().catch(() => ({}))) as { kind?: string; value?: string };
  return handle(async () => {
    await requireUser();
    return lookupContext(kind, value);
  });
}
