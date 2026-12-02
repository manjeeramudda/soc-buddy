import { connection } from "next/server";
import { handle } from "@/lib/http";
import { loadQueue } from "@/lib/queue";
import { requireUser } from "@/lib/session";

/** The queue: Sumo's Insights, each with Sumo's own AI verdict and comment count. No model call. */
export async function GET() {
  await connection(); // always request-time: never call Sumo during a build
  return handle(async () => {
    await requireUser();
    return loadQueue();
  });
}
