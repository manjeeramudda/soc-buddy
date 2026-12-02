/**
 * Sign-in through Auth0 (email/password test users now; the customer's
 * Okta or Entra as an enterprise connection later, with no code change).
 *
 * DECISION: the client is created only when AUTH0_DOMAIN is set. Without it,
 * SOC Buddy keeps the laptop behaviour (a silent session for the local
 * analyst), except in a hosted deployment, which refuses to run open
 * (see requireUser in lib/session.ts).
 */
import { Auth0Client } from "@auth0/nextjs-auth0/server";

/** Custom ID-token claim set by the Auth0 Post-Login Action. */
export const ROLES_CLAIM = "https://soc-buddy/roles";

export const auth0Configured = () => Boolean(process.env.AUTH0_DOMAIN);

let client: Auth0Client | undefined;

/**
 * The Auth0 connection every sign-in goes to, e.g. `email` for passwordless
 * codes. Unset: Auth0's own login page picks (username/password, Google...).
 *
 * DECISION: set it on the client, not only on the proxy's redirect, so every
 * way into /auth/login (expired session, Sign out then back in, a bookmark)
 * lands on the same screen. Auth0's default page can't start a passwordless
 * sign-in by itself: with only Email enabled it fails with "no connections
 * enabled for the client". A `?connection=` on the URL still wins.
 */
const connection = process.env.AUTH0_CONNECTION?.trim() || undefined;

export function auth0(): Auth0Client {
  client ??= new Auth0Client({
    ...(connection && { authorizationParameters: { connection } }),
    // The SDK keeps only standard claims in the session cookie unless this
    // hook is set. Keep them plus the roles claim, and nothing else.
    async beforeSessionSaved(session) {
      const { sub, name, email, email_verified, picture } = session.user;
      const roles = session.user[ROLES_CLAIM];
      return {
        ...session,
        user: { sub, name, email, email_verified, picture, [ROLES_CLAIM]: Array.isArray(roles) ? roles : [] },
      };
    },
  });
  return client;
}
