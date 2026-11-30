/**
 * Which Insights an analyst may ask the assistant about.
 *
 * DECISION: an analyst can access an Insight when it's in the queue SOC Buddy
 * shows them (Sumo's Insight list for this org, which is what the UI lists).
 * An ID that isn't there (another tenant's, a closed one the queue doesn't
 * show, or a made-up one) is refused before anything reaches the agent.
 * SOC_DENY_INSIGHTS (comma-separated readable IDs) withholds specific
 * Insights, e.g. ones restricted to another team.
 */
import "server-only";
import { listInsights } from "./sumo";

export type InsightRef = { id: string; readableId: string; name: string; entity: string };

const ID = /^([0-9a-f-]{20,64}|INSIGHT-\d{1,8})$/i;

export const validInsightRef = (v: unknown): v is string => typeof v === "string" && ID.test(v);

export async function accessibleInsight(analyst: string, ref: string): Promise<InsightRef | null> {
  void analyst; // one queue per org today; per-analyst rules plug in here
  const deny = new Set((process.env.SOC_DENY_INSIGHTS ?? "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean));
  const q = ref.toUpperCase();
  const hit = (await listInsights()).find((i) => i.id.toUpperCase() === q || i.readableId.toUpperCase() === q);
  if (!hit || deny.has(hit.readableId.toUpperCase())) return null;
  return { id: hit.id, readableId: hit.readableId, name: hit.name, entity: hit.entity.value };
}
