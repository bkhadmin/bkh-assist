import { createHash, timingSafeEqual } from "node:crypto";
import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import { assistQuery } from "@/lib/assist";
import { ProviderIdError, fetchProfile, mapProfile, providerIdEnabled } from "@/lib/providerid";
import { providerLoginEnabled, verifySsoToken } from "@/lib/providerlogin";

// userId = users.id (absent for the super user), role = users.role ("admin" for the super user).
declare module "next-auth" {
  interface User {
    userId?: string;
    role?: string;
    /** users.is_approve, Provider ID sign-ins only */
    approved?: boolean;
  }
  interface Session {
    user: { userId?: string; role?: string } & DefaultSession["user"];
  }
}
declare module "@auth/core/jwt" {
  interface JWT {
    userId?: string;
    role?: string;
  }
}

// Hash first so both sides are 32 bytes: timingSafeEqual needs equal lengths and must not leak the real length.
const sha256 = (s: string) => createHash("sha256").update(s).digest();
const safeEqual = (a: string, b: string) => timingSafeEqual(sha256(a), sha256(b));

const providers: Provider[] = [];

// Super user from .env, signs in at /super/login. Off unless both vars are set, so an empty password can never match.
const { AUTH_ADMIN_USER: adminUser, AUTH_ADMIN_PASSWORD: adminPassword } = process.env;
export const superUserEnabled = Boolean(adminUser && adminPassword);
if (adminUser && adminPassword) {
  providers.push(
    Credentials({
      credentials: { username: {}, password: {} },
      authorize({ username, password }) {
        // Compare both fields every time, so the response time does not tell which one was wrong.
        const userOk = safeEqual(String(username ?? ""), adminUser);
        const passOk = safeEqual(String(password ?? ""), adminPassword);
        return userOk && passOk ? { id: "admin", name: adminUser, role: "admin" } : null;
      },
    }),
  );
}

// SSO: MOPH Health ID + Provider ID (lib/providerid.ts). /login/sso sends the user to Health ID; /auth/callback checks
// the state and calls signIn("providerid", { code }); authorize exchanges the code and saves the user.
class NoProviderId extends CredentialsSignin {
  code = "no_provider_id"; // the person has a Health ID but no Provider ID
}
if (providerIdEnabled) {
  providers.push(
    Credentials({
      id: "providerid",
      credentials: { code: {} },
      async authorize({ code }) {
        if (typeof code !== "string" || !code) return null;
        let profile: Record<string, unknown>;
        try {
          profile = await fetchProfile(code);
        } catch (e) {
          if (e instanceof ProviderIdError && e.message === "no_provider_id") throw new NoProviderId();
          console.error("[auth/providerid]", e instanceof Error ? e.message : "unknown"); // never the profile
          return null;
        }
        return saveUser(mapProfile(profile), profile);
      },
    }),
  );
}

// Central login (lib/providerlogin.ts): it POSTs sso_token to /auth/sso, which calls signIn("providerlogin", { token }).
if (providerLoginEnabled) {
  providers.push(
    Credentials({
      id: "providerlogin",
      credentials: { token: {} },
      authorize({ token }) {
        const c = typeof token === "string" ? verifySsoToken(token) : null;
        if (!c) return null;
        const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
        const org = { org_code: str(c.hcode), org_name: str(c.hnameTh), job_position: str(c.position) };
        return saveUser(
          {
            providerId: str(c.providerId),
            pname: str(c.titleTh),
            fname: str(c.firstnameTh) ?? "",
            lname: str(c.lastnameTh) ?? "",
            jobPosition: org.job_position,
            organizations: org.org_code || org.org_name ? [org] : [],
          },
          c,
        );
      },
    }),
  );
}

type NewUser = ReturnType<typeof mapProfile>;
/** Insert or refresh the users row of a Provider ID sign-in; the Auth.js user, or null without a Provider ID. */
async function saveUser(u: NewUser, profile: object) {
  if (!u.providerId) return null;
  const [row] = await assistQuery<{ id: string; role: string; is_approve: boolean }>(UPSERT_USER, [
    u.providerId,
    u.pname,
    u.fname,
    u.lname,
    // JSON as strings: pg would turn an array into a PG array literal
    JSON.stringify(profile),
    u.jobPosition,
    JSON.stringify(u.organizations),
  ]);
  return { id: row.id, name: `${u.pname ?? ""}${u.fname} ${u.lname}`.trim(), userId: row.id, role: row.role, approved: row.is_approve };
}

// Params: [provider_id, pname, fname, lname, the Provider ID profile as JSON]; absent values are null. profile is replaced
// on every sign-in and stays in the DB only (it holds hash_cid), never in the JWT or session.
// job_position and organizations mirror the profile, so they are overwritten on every sign-in too.
const UPSERT_USER = `
INSERT INTO users (provider_id, pname, fname, lname, profile, job_position, organizations)
VALUES ($1, $2, coalesce($3, ''), coalesce($4, ''), $5::jsonb, $6, $7::jsonb)
ON CONFLICT (provider_id) DO UPDATE
  SET pname = coalesce($2, users.pname),
      fname = coalesce($3, users.fname),
      lname = coalesce($4, users.lname),
      profile = $5::jsonb,
      job_position = $6,
      organizations = $7::jsonb
RETURNING id, role, permission, is_approve`;

// users.organizations: [{ org_code, org_name, job_position }] from Provider ID organization[] (hcode, hname_th, position).

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers,
  // No DB adapter yet: the session is an encrypted JWT cookie (AUTH_SECRET). 3 days, sliding: proxy.ts re-issues the
  // cookie on every request, so it expires after 3 idle days. jwt.maxAge defaults to this value.
  session: { strategy: "jwt", maxAge: 60 * 60 * 24 * 3 },
  // Auth.js errors land on /login?error=<type>.
  pages: { signIn: "/login", error: "/login" },
  callbacks: {
    signIn({ user, account }) {
      // Unapproved: the row stays so an admin can approve it on /admin/users.
      if ((account?.provider === "providerid" || account?.provider === "providerlogin") && !user.approved) return "/login?error=pending";
      return true;
    },
    // ponytail: role and approval are read at sign-in only, so a change applies at the next sign-in.
    jwt({ token, user }) {
      if (user) {
        token.userId = user.userId;
        token.role = user.role;
      }
      return token;
    },
    session({ session, token }) {
      session.user.userId = token.userId;
      session.user.role = token.role;
      return session;
    },
  },
});
