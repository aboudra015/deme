import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, withTenant } from "@/db/client";
import { categories, teamMembers, teams, tenants, type Role } from "@/db/schema";
import { getAuth } from "@/lib/auth";

export const TRIAL_DAYS = 14;

export const signupSchema = z.object({
  organization: z.string().trim().min(2).max(120),
  name: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8).max(128),
});
export type SignupInput = z.infer<typeof signupSchema>;

export type SignupResult =
  | { ok: true; tenantId: string; userId: string }
  | { ok: false; error: "invalid" | "email_taken" | "unknown" };

/** Catégories proposées à toute nouvelle structure (modifiables ensuite). */
export const DEFAULT_CATEGORIES = [
  "Matériel",
  "Logiciels",
  "Réseau et Internet",
  "Comptes et accès",
  "Messagerie",
  "Impression",
] as const;

export function slugify(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "structure"
  );
}

async function uniqueSlug(base: string): Promise<string> {
  const db = getDb();
  let candidate = base;
  for (let i = 0; i < 5; i++) {
    const existing = await db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, candidate));
    if (existing.length === 0) return candidate;
    candidate = `${base}-${Math.random().toString(36).slice(2, 6)}`;
  }
  return `${base}-${crypto.randomUUID().slice(0, 8)}`;
}

/**
 * Inscription d'une structure : crée le tenant (en essai de 14 jours), son administrateur,
 * une équipe « Support » et les catégories par défaut.
 * Appelée par l'action serveur d'inscription ; Better Auth pose le cookie de session.
 */
export async function createTenantWithAdmin(raw: unknown): Promise<SignupResult> {
  const parsed = signupSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const input = parsed.data;
  const db = getDb();

  const trialEndsAt = new Date(Date.now() + TRIAL_DAYS * 24 * 60 * 60 * 1000);
  const [tenant] = await db
    .insert(tenants)
    .values({
      name: input.organization,
      slug: await uniqueSlug(slugify(input.organization)),
      plan: "trial",
      trialEndsAt,
    })
    .returning({ id: tenants.id });

  let userId: string;
  try {
    const res = await getAuth().api.signUpEmail({
      body: {
        name: input.name,
        email: input.email,
        password: input.password,
        tenantId: tenant.id,
        role: "admin",
      },
    });
    userId = res.user.id;
  } catch (err) {
    await db.delete(tenants).where(eq(tenants.id, tenant.id));
    if (err instanceof APIError && /exist/i.test(String(err.body?.code ?? err.message))) {
      return { ok: false, error: "email_taken" };
    }
    console.error("Échec de l'inscription", err);
    return { ok: false, error: "unknown" };
  }

  await withTenant(tenant.id, async (tx) => {
    const [team] = await tx
      .insert(teams)
      .values({ tenantId: tenant.id, name: "Support" })
      .returning({ id: teams.id });
    await tx.insert(teamMembers).values({ tenantId: tenant.id, teamId: team.id, userId });
    await tx
      .insert(categories)
      .values(DEFAULT_CATEGORIES.map((name) => ({ tenantId: tenant.id, name })));
  });

  return { ok: true, tenantId: tenant.id, userId };
}

/**
 * Ajoute un membre (agent ou demandeur) à une structure existante.
 * Sert aux données de démo aujourd'hui, et à l'invitation des utilisateurs plus tard.
 */
export async function addMember(
  tenantId: string,
  input: { name: string; email: string; password: string; role: Role },
): Promise<string> {
  const res = await getAuth().api.signUpEmail({
    body: { ...input, email: input.email.trim().toLowerCase(), tenantId },
  });
  return res.user.id;
}

/** Nombre de jours d'essai restants (0 si l'essai est terminé ou absent). */
export function trialDaysLeft(trialEndsAt: Date | null, now = new Date()): number {
  if (!trialEndsAt) return 0;
  return Math.max(0, Math.ceil((trialEndsAt.getTime() - now.getTime()) / (24 * 60 * 60 * 1000)));
}
