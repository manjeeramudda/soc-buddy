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
