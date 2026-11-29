/**
 * Which containment actions SOC Buddy offers for an Insight.
 *
 * DECISION: no model picks the action. It's a fixed mapping from the
 * Insight's entity type, offered only when Sumo's own triage says MALICIOUS
 * or SUSPICIOUS. The analyst still chooses and confirms. The API route checks
 * this again, so the UI can't be bypassed to contain a benign Insight.
 *
 * Shared by the client (to draw buttons) and the server (to enforce).
 */
export type ContainmentType = "isolate_host" | "disable_user" | "revoke_app_grant";

export type ContainmentOption = {
  type: ContainmentType;
  label: string;
  /** Prefilled target; null means the analyst types it (e.g. an app name). */
  target: string | null;
  targetLabel: string;
};

const ACTIONABLE = new Set(["MALICIOUS", "SUSPICIOUS"]);

export function containmentFor(entity: { type: string; value: string }, verdict: string | null | undefined): ContainmentOption[] {
  if (!verdict || !ACTIONABLE.has(verdict)) return [];
  const t = entity.type.toLowerCase();
  if (t.includes("hostname") || t === "host" || t.includes("device")) {
    return [{ type: "isolate_host", label: "Isolate host", target: entity.value, targetLabel: "Host" }];
  }
  if (t.includes("username") || t === "user") {
    return [
      { type: "disable_user", label: "Disable user", target: entity.value, targetLabel: "User" },
      { type: "revoke_app_grant", label: "Revoke app grant", target: null, targetLabel: "App name" },
    ];
  }
  return [];
}

export const ACTION_LABEL: Record<ContainmentType, string> = {
  isolate_host: "Isolate host",
  disable_user: "Disable user",
  revoke_app_grant: "Revoke app grant",
};
