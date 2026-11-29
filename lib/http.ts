import "server-only";
import { HttpError } from "./sumo";

/** Runs a route body and turns thrown errors into JSON responses. */
export async function handle(fn: () => Promise<unknown>) {
  try {
    return Response.json(await fn());
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[soc-buddy] ${status} ${message}`);
    return Response.json({ error: message }, { status });
  }
}

export const bad = (message: string) => new HttpError(400, message);
