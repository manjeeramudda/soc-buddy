/** One company-context lookup through the customer's read-only soc-enrichment Lambda. */
import "server-only";
import { invokeLambda } from "./aws";
import { bad } from "./http";

const KINDS = new Set(["user", "asset", "changes", "intel"]);

export async function lookupContext(kind: unknown, value: unknown) {
  if (typeof kind !== "string" || !KINDS.has(kind)) throw bad("kind must be one of user, asset, changes, intel");
  if (typeof value !== "string" || !/^[A-Za-z0-9._@:-]{1,128}$/.test(value)) {
    throw bad("value must be a plain user, host, IP or domain");
  }
  const started = Date.now();
  const result = await invokeLambda<Record<string, unknown>>("soc-enrichment", { action: kind, value });
  return { kind, value, result, ms: Date.now() - started };
}
