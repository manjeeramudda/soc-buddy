/**
 * The handoff note: a plain-text summary to paste into Slack, a ticket or a
 * shift handoff. Built from data already loaded; no model call. Shared by the
 * review panel's "Copy handoff note" button and the agent's draftHandoffNote
 * tool, so both produce the same note.
 */
import type { Comment, InsightRow, Triage } from "./sumo";
import { hasVerdict, verdictLabelAt } from "./verdict";

const stripTicks = (s: string) => s.replace(/`/g, "");

export function handoffNote(
  row: Pick<InsightRow, "readableId" | "name" | "entity" | "severity" | "confidence" | "created">,
  detail: { triage: Triage | null; comments: Comment[]; sumoUrl: string },
  summary: string | null,
) {
  const t = detail.triage;
  const sev =
    t?.recommendedSeverity && t.recommendedSeverity !== row.severity
      ? `${t.recommendedSeverity} (Sumo AI, was ${row.severity})`
      : row.severity;
  const actions = detail.comments.filter((c) => c.body.startsWith("[SOC Buddy]")).map((c) => c.body.split("\n")[0]);
  return [
    `*${row.readableId} · ${row.name}*`,
    `Entity: ${row.entity.value} (${row.entity.type})`,
    `Sumo AI verdict: ${verdictLabelAt(t?.verdict ?? null, row.created)} · severity ${sev}${row.confidence !== null && hasVerdict(t?.verdict ?? null) ? ` · confidence ${Math.round(row.confidence * 100)}%` : ""}`,
    "",
    ...(summary ? [`Summary: ${summary}`] : []),
    ...(t?.keyEvidence.length ? ["", "Key evidence:", ...t.keyEvidence.slice(0, 3).map((e) => `- ${stripTicks(e.title)}`)] : []),
    ...(actions.length ? ["", "Actions taken:", ...actions.map((a) => `- ${a}`)] : []),
    "",
    `Open in Sumo: ${detail.sumoUrl}`,
  ].join("\n");
}
