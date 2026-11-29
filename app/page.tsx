// SOC Buddy reviews what Sumo Cloud SIEM already analysed. The queue loads
// from /api/insights on the client so the page never calls Sumo at build time.
export { default } from "./queue";
