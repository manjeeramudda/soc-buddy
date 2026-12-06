// SOC Buddy reviews what Sumo Cloud SIEM already analysed.
//
// The frame of the page is prerendered and served from the CDN. The queue
// itself streams into the same response from <SeededQueue>, behind Suspense,
// so the table (the page's largest paint) doesn't wait for the JS bundle and a
// second request to /api/insights. Sumo is still only called at request time,
// never at build time: connection() keeps the queue out of the prerender.
import { Suspense } from "react";
import { connection } from "next/server";
import { loadQueue } from "@/lib/queue";
import { requireUser } from "@/lib/session";
import { HttpError } from "@/lib/sumo";
import Home, { type QueueData } from "./queue";

export default function Page() {
  return (
    <Suspense fallback={<Home deferred />}>
      <SeededQueue />
    </Suspense>
  );
}

async function SeededQueue() {
  await connection();
  let initial: QueueData | null = null;
  try {
    // The same checks as /api/insights: a signed-in user first, then the queue.
    await requireUser();
    initial = await loadQueue();
  } catch (err) {
    // No session or a Sumo error: render without data and let the browser take
    // the /api/insights path, which already sends a 401 to sign-in and shows errors.
    if (!(err instanceof HttpError && err.status === 401)) {
      console.warn(`[soc-buddy] server-rendered queue failed, falling back to the browser: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return <Home initial={initial} />;
}
