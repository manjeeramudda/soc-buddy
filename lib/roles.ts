/**
 * What each role may change. Reading, chat and company context need only a
 * signed-in user; these are the writes.
 *
 *   analyst:   comment on an Insight
 *   responder: comment, and run containment through soc-response
 *
 * SOC_READ_ONLY=1 stays as a kill switch: it turns every write off for
 * everyone, whatever their role.
 */
import "server-only";
import { readOnly } from "./mode";

export const ROLES = ["analyst", "responder"] as const;
export type Role = (typeof ROLES)[number];
export type Permission = "comment" | "contain";
export type User = { analyst: string; roles: Role[] };

const GRANTS: Record<Role, Permission[]> = {
  analyst: ["comment"],
  responder: ["comment", "contain"],
};

export function can(user: User, permission: Permission): boolean {
  if (readOnly()) return false;
  return user.roles.some((r) => GRANTS[r].includes(permission));
}

export const toRoles = (claim: unknown): Role[] =>
  Array.isArray(claim) ? ROLES.filter((r) => claim.includes(r)) : [];
