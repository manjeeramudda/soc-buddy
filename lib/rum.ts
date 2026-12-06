/**
 * CloudWatch RUM: real-user Core Web Vitals (LCP, TTFB, INP, CLS) on both
 * deployments, from the app monitor in aws/rum.yaml (stack soc-buddy-rum).
 *
 * The IDs are public by design: the identity pool only hands browsers an
 * anonymous role that can send events to this one app monitor.
 *
 * DECISION: same code and same reporting on Amplify and Vercel. Every event
 * carries its page's `domain`, so the two platforms are compared by filtering
 * on soc-buddy.amplify.app vs soc-buddy.vercel.app.
 */
export const RUM = {
  appMonitorId: "b86ceccf-8994-4d97-b797-a74225bcce8b",
  identityPoolId: "us-east-1:cea16b37-d319-415b-b5f0-ee5cede58f74",
  region: "us-east-1",
} as const;

const REPORTING_HOSTS = new Set([
  "soc-buddy.amplify.app",
  "soc-buddy.vercel.app",
  // Local production build (`next start`), for checking the wiring.
  "localhost",
]);

/** Only the hosts the app monitor accepts; anything else sends nothing. */
export function shouldReport(hostname: string): boolean {
  return REPORTING_HOSTS.has(hostname);
}
