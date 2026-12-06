/**
 * Keeps the queue's Sumo cache warm. Vercel Schedules calls this every 5 minutes
 * (vercel.json), so the cached Insight list never reaches its 10-minute expiry
 * and the first analyst after a quiet spell doesn't wait ~1.4 s on Sumo.
 *
 * It reads the queue rather than revalidating a tag: a revalidation only marks
 * the entry stale, and nothing refetches it until someone reads it.
 *
 * DECISION: a path target with CRON_SECRET, not a private function target.
 * Next.js builds this route into its own output, and a path target is the
 * documented way to schedule a Next route. Returns counts only, never Insight data.
 */
import { connection } from "next/server";
import { loadQueue } from "@/lib/queue";

export async function GET(request: Request) {
  await connection();
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const started = Date.now();
  const { insights } = await loadQueue();
  return Response.json({ insights: insights.length, ms: Date.now() - started });
}
