import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb, withTenant } from "../src/db/client";
import { categories, teams, tenants, user } from "../src/db/schema";
import { createTenantWithAdmin } from "../src/server/tenants";

/**
 * Données de démonstration : la structure « Démo SARL » et son administrateur.
 *   Email : demo@deme.africa — Mot de passe : demo-deme-2026
 * Relançable sans risque : ne fait rien si le compte existe déjà.
 */
const DEMO = {
  organization: "Démo SARL",
  name: "Aminata Traoré",
  email: "demo@deme.africa",
  password: "demo-deme-2026",
};

async function main() {
  const db = getDb();
  const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, DEMO.email));
  if (existing.length > 0) {
    console.log("Les données de démo existent déjà.");
    return;
  }

  const res = await createTenantWithAdmin(DEMO);
  if (!res.ok) throw new Error(`Échec de la création de la démo : ${res.error}`);

  await withTenant(res.tenantId, async (tx) => {
    await tx.insert(teams).values([
      { tenantId: res.tenantId, name: "Réseau et infrastructure" },
      { tenantId: res.tenantId, name: "Applications métier" },
    ]);
    const [hardware] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.name, "Matériel"));
    await tx.insert(categories).values([
      { tenantId: res.tenantId, name: "Poste de travail", parentId: hardware.id, kind: "incident" },
      { tenantId: res.tenantId, name: "Demande de matériel", parentId: hardware.id, kind: "request" },
    ]);
  });

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, res.tenantId));
  console.log(`Démo créée : ${tenant.name} (${tenant.slug}) — ${DEMO.email} / ${DEMO.password}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
