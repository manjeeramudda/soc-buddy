/**
 * AWS adapter: the customer's Lambdas. Server-side only.
 *
 *  - soc-enrichment (read-only): company context Sumo doesn't have
 *    (HR/travel, asset criticality, change tickets, threat intel).
 *  - soc-response (writes): containment, keyed on an idempotency key so a
 *    double click or a retry never acts twice.
 *
 * Credentials:
 *  - Laptop: the default AWS chain (AWS_PROFILE).
 *  - AWS (Amplify): the default chain picks up the environment's IAM role.
 *  - Vercel: OIDC federation. The function's Vercel OIDC token is exchanged
 *    for short-lived credentials on AWS_ROLE_ARN, so no AWS keys are stored.
 *    The role trusts only this project and environment, and may only invoke
 *    these two Lambdas (production) or soc-enrichment (preview).
 */
import "server-only";
import { InvokeCommand, LambdaClient } from "@aws-sdk/client-lambda";
import { awsCredentialsProvider } from "@vercel/functions/oidc";
import { HttpError } from "./sumo";

let client: LambdaClient | undefined;
function lambda() {
  if (client) return client;
  const roleArn = process.env.AWS_ROLE_ARN;
  if (process.env.VERCEL && !roleArn) throw new HttpError(500, "AWS_ROLE_ARN must be set on Vercel");
  client = new LambdaClient({
    region: process.env.AWS_REGION ?? "us-east-1",
    // Undefined credentials = the default chain (laptop profile, or Amplify's role).
    credentials: process.env.VERCEL && roleArn ? awsCredentialsProvider({ roleArn, roleSessionName: "soc-buddy" }) : undefined,
  });
  return client;
}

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
