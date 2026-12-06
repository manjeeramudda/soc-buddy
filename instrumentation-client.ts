// Runs in the browser before the app hydrates (Next.js instrumentation-client).
import { RUM, shouldReport } from "@/lib/rum";

// Dev server is skipped: its numbers are not representative.
if (shouldReport(window.location.hostname) && process.env.NODE_ENV === "production") {
  // DECISION: loaded lazily so the RUM client is not in the main bundle and
  // does not slow the LCP it measures. Web-vitals observers read buffered
  // entries, so LCP and TTFB from before it loads are still reported.
  import("aws-rum-web")
    .then(({ AwsRum }) => {
      new AwsRum(RUM.appMonitorId, "1.0.0", RUM.region, {
        identityPoolId: RUM.identityPoolId,
        endpoint: `https://dataplane.rum.${RUM.region}.amazonaws.com`,
        telemetries: ["performance"],
        sessionSampleRate: 1,
        allowCookies: false,
      });
    })
    .catch(() => {
      // Monitoring must never break the console.
    });
}
