/**
 * Signed-in session for measurement runs.
 *
 * Makes an Auth0 session cookie for the analyst test user with the SDK's own
 * test helper, encrypted with the same AUTH0_SECRET the platform uses. The
 * secrets live only in measure/.env.local (git-ignored). The analyst role can
 * read and comment; the scripts never call comment or containment.
 */
import { readFileSync } from "node:fs";
import { generateSessionCookie } from "@auth0/nextjs-auth0/testing";

export const TARGETS = {
  vercel: {
    app: "https://soc-buddy.vercel.app",
    agent: "https://soc-buddy-agent.vercel.app",
    secretVar: "AUTH0_SECRET_VERCEL",
  },
  aws: {
    app: "https://soc-buddy.amplify.app",
    agent: "https://6lhod5hwtg2q4z6sg66owerw3m0kwzqn.lambda-url.us-east-1.on.aws",
    secretVar: "AUTH0_SECRET_AWS",
  },
};

function env() {
  const file = new URL("./.env.local", import.meta.url);
  const out = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** "__session=<encrypted>" for one platform, valid for an hour. */
export async function sessionCookie(platform, email = "analyst@socbuddy.example", roles = ["analyst"]) {
  const secret = env()[TARGETS[platform].secretVar];
  if (!secret) throw new Error(`${TARGETS[platform].secretVar} missing from measure/.env.local`);
  const now = Math.floor(Date.now() / 1000);
  const value = await generateSessionCookie(
    {
      user: { sub: `measure|${email}`, email, "https://soc-buddy/roles": roles },
      tokenSet: { accessToken: "measure", expiresAt: now + 3600 },
      internal: { sid: `measure-${now}`, createdAt: now },
    },
    { secret },
  );
  return `__session=${value}`;
}
