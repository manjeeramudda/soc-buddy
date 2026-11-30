import { connection, type NextRequest } from "next/server";
import { handle } from "@/lib/http";
import { loadQueue } from "@/lib/queue";
import { requireServiceToken } from "@/lib/service";

/** Agent (service token): the queue, same data as /api/insights. */
export async function GET(req: NextRequest) {
  await connection();
  return handle(async () => {
    requireServiceToken(req);
    return loadQueue();
  });
}
