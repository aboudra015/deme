import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { categories, teamMembers, teams, tenants, user } from "@/db/schema";
import { addMember, createTenantWithAdmin, DEFAULT_CATEGORIES, slugify, trialDaysLeft } from "@/server/tenants";

const created: string[] = [];
const email = () => `test-${crypto.randomUUID()}@exemple.ml`;

afterAll(async () => {
  for (const id of created) await getDb().delete(tenants).where(eq(tenants.id, id));
  await closeDb();
});

describe("inscription d'une structure", () => {
  it("crée la structure en essai, son administrateur, une équipe et les catégories par défaut", async () => {
    const mail = email();
    const res = await createTenantWithAdmin({
      organization: "Clinique du Fleuve",
      name: "Moussa Keïta",
      email: mail,
      password: "motdepasse-solide",
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    created.push(res.tenantId);

    const [tenant] = await getDb().select().from(tenants).where(eq(tenants.id, res.tenantId));
    expect(tenant.plan).toBe("trial");
    expect(tenant.slug).toMatch(/^clinique-du-fleuve/);
    expect(trialDaysLeft(tenant.trialEndsAt)).toBe(14);

    const [admin] = await getDb().select().from(user).where(eq(user.id, res.userId));
    expect(admin.role).toBe("admin");
    expect(admin.tenantId).toBe(res.tenantId);
    expect(admin.email).toBe(mail);

    const data = await withTenant(res.tenantId, async (tx) => ({
      teams: await tx.select().from(teams),
      members: await tx.select().from(teamMembers),
      categories: await tx.select().from(categories),
    }));
    expect(data.teams.map((t) => t.name)).toEqual(["Support"]);
    expect(data.members).toEqual([expect.objectContaining({ userId: res.userId })]);
    expect(data.categories.map((c) => c.name).sort()).toEqual([...DEFAULT_CATEGORIES].sort());
  });

  it("refuse un email déjà utilisé sans laisser de structure orpheline", async () => {
    const mail = email();
    const first = await createTenantWithAdmin({
      organization: "Première",
      name: "Awa Diallo",
      email: mail,
      password: "motdepasse-solide",
    });
    if (first.ok) created.push(first.tenantId);

    const before = await getDb().select({ id: tenants.id }).from(tenants);
    const second = await createTenantWithAdmin({
      organization: "Seconde",
      name: "Awa Diallo",
      email: mail.toUpperCase(),
      password: "motdepasse-solide",
    });
    const after = await getDb().select({ id: tenants.id }).from(tenants);

    expect(second).toEqual({ ok: false, error: "email_taken" });
    expect(after).toHaveLength(before.length);
  });

  it("ajoute un agent à une structure existante", async () => {
    const res = await createTenantWithAdmin({
      organization: "Avec agent",
      name: "Admin",
      email: email(),
      password: "motdepasse-solide",
    });
    if (!res.ok) throw new Error(res.error);
    created.push(res.tenantId);
    const id = await addMember(res.tenantId, { name: "Seydou", email: email(), password: "motdepasse-solide", role: "agent" });
    const [agent] = await getDb().select().from(user).where(eq(user.id, id));
    expect(agent).toMatchObject({ tenantId: res.tenantId, role: "agent" });
  });

  it("refuse des données invalides", async () => {
    const res = await createTenantWithAdmin({ organization: "X", name: "", email: "pas-un-email", password: "court" });
    expect(res).toEqual({ ok: false, error: "invalid" });
  });
});

describe("utilitaires", () => {
  it("slugify retire accents et caractères spéciaux", () => {
    expect(slugify("Société Malienne d'Électricité !")).toBe("societe-malienne-d-electricite");
    expect(slugify("***")).toBe("structure");
  });

  it("trialDaysLeft compte les jours restants et ne descend pas sous zéro", () => {
    const now = new Date("2026-12-01T10:00:00Z");
    expect(trialDaysLeft(new Date("2026-12-15T10:00:00Z"), now)).toBe(14);
    expect(trialDaysLeft(new Date("2026-11-20T10:00:00Z"), now)).toBe(0);
    expect(trialDaysLeft(null, now)).toBe(0);
  });
});
