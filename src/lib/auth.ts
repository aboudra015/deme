import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { getDb } from "@/db/client";
import * as schema from "@/db/schema";

function createAuth() {
  return betterAuth({
    appName: "Demè",
    secret: process.env.BETTER_AUTH_SECRET,
    // Sur Render, l'adresse publique est fournie automatiquement (RENDER_EXTERNAL_URL).
    baseURL: process.env.BETTER_AUTH_URL || process.env.RENDER_EXTERNAL_URL,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 8 },
    user: {
      additionalFields: {
        // Posés uniquement côté serveur par l'inscription d'une structure (src/app/(auth)/actions.ts).
        tenantId: { type: "string", required: false },
        role: { type: "string", required: false, defaultValue: "requester" },
      },
    },
    // L'inscription publique par l'API est fermée : un compte est toujours créé avec sa structure,
    // par l'action serveur, pour qu'aucun client ne puisse choisir son tenant_id ou son rôle.
    disabledPaths: ["/sign-up/email"],
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
const globalForAuth = globalThis as unknown as { demeAuth?: Auth };

/** Instance Better Auth, créée au premier usage (le build ne requiert pas de base de données). */
export function getAuth(): Auth {
  if (!globalForAuth.demeAuth) globalForAuth.demeAuth = createAuth();
  return globalForAuth.demeAuth;
}
