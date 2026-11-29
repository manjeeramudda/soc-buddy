/**
 * AWS adapter: the customer's Lambdas. Server-side only.
 *
 *  - soc-enrichment (read-only): company context Sumo doesn't have
 *    (HR/travel, asset criticality, change tickets, threat intel).
 *  - soc-response (writes): containment, keyed on an idempotency key so a
 *    double click or a retry never acts twice.
 *
 * Credentials come from the default AWS chain (AWS_PROFILE locally). Adapted
 * from soc-agent-vercel/lib/customer/aws.ts without the Vercel OIDC branch,
 * since SOC Buddy runs on a laptop for now.
 */
import "server-only";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { HttpError } from "./sumo";

let client: LambdaClient | undefined;
const lambda = () => (client ??= new LambdaClient({ region: process.env.AWS_REGION ?? "us-east-1" }));

export async function invokeLambda<T>(functionName: "soc-enrichment" | "soc-response", payload: unknown): Promise<T> {
  let res;
  try {
    res = await lambda().send(
      new InvokeCommand({
        FunctionName: functionName,
        InvocationType: "RequestResponse",
        Payload: new TextEncoder().encode(JSON.stringify(payload)),
      }),
    );
  } catch (err) {
    const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    const status = e.$metadata?.httpStatusCode;
    throw new HttpError(status === 403 ? 403 : 502, `Lambda ${functionName}: ${e.name ?? "error"} ${e.message ?? ""}`.trim());
  }
  const body = res.Payload ? JSON.parse(new TextDecoder().decode(res.Payload)) : null;
  if (res.FunctionError) {
    throw new HttpError(400, `Lambda ${functionName} rejected the request: ${body?.errorMessage ?? res.FunctionError}`);
  }
  return body as T;
}
