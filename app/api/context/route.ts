import type { NextRequest } from "next/server";
import { invokeLambda } from "@/lib/aws";
import { bad, handle } from "@/lib/http";

const KINDS = new Set(["user", "asset", "changes", "intel"]);

/** One company-context lookup through the customer's soc-enrichment Lambda. */
export async function POST(req: NextRequest) {
  const { kind, value } = (await req.json().catch(() => ({}))) as { kind?: string; value?: string };
  return handle(async () => {
    if (!kind || !KINDS.has(kind)) throw bad("kind must be one of user, asset, changes, intel");
    if (typeof value !== "string" || !/^[A-Za-z0-9._@:-]{1,128}$/.test(value)) {
      throw bad("value must be a plain user, host, IP or domain");
    }
    const started = Date.now();
    const result = await invokeLambda<Record<string, unknown>>("soc-enrichment", { action: kind, value });
    return { kind, value, result, ms: Date.now() - started };
  });
}
