import type { Verdict } from "./sumo";

const VERDICT_LABEL: Record<string, string> = {
  MALICIOUS: "Malicious",
  SUSPICIOUS: "Suspicious",
  BENIGN: "Benign",
  INCONCLUSIVE: "Inconclusive",
  IN_PROGRESS: "Sumo is triaging",
  NOT_STARTED: "Not triaged",
  ERROR: "Triage error",
};

/** Shared by the UI and the server (handoff note). */
export const verdictLabel = (v: Verdict | string | null) => (v ? (VERDICT_LABEL[v] ?? v) : "Not triaged");

/** Sumo returns some timestamps without a zone; they're UTC. */
export const toMs = (iso: string) => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`);

const FINAL = new Set(["MALICIOUS", "SUSPICIOUS", "BENIGN", "INCONCLUSIVE"]);

/**
 * Sumo's AI triage reached a verdict.
 *
 * DECISION: the Insight's confidence score is shown only next to a final
 * verdict. It is Cloud SIEM's own score, not triage progress, and beside
 * "Sumo is triaging" it reads like a progress bar.
 */
export const hasVerdict = (v: Verdict | string | null) => !!v && FINAL.has(v);

/**
 * How long Sumo's AI triage normally takes, with headroom. Observed in the
 * trial org: finished triages took minutes; stuck ones never finished, and
 * Sumo's API offers no way to restart them.
 */
export const TRIAGE_STALL_MS = 60 * 60_000;

/** Sumo has said "in progress" for longer than a triage takes: treat it as stalled. */
export const triageStalled = (v: Verdict | string | null, created: string, now = Date.now()) =>
  v === "IN_PROGRESS" && now - toMs(created) > TRIAGE_STALL_MS;

/** Label that also says when Sumo's triage looks stuck. */
export const verdictLabelAt = (v: Verdict | string | null, created: string, now = Date.now()) =>
  triageStalled(v, created, now) ? "Sumo triage stalled" : verdictLabel(v);
