import { eq } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { categories, teams, tenants, user, type Role } from "@/db/schema";
import type { Actor } from "@/server/tickets/service";

/** Crée une structure de test avec un admin, un agent, deux demandeurs, une équipe et une catégorie. */
export async function makeTenant(label = "Test") {
  const db = getDb();
  const [tenant] = await db
    .insert(tenants)
    .values({ name: label, slug: `t-${crypto.randomUUID()}` })
    .returning({ id: tenants.id });

  const mk = async (role: Role, name: string): Promise<Actor> => {
    const id = crypto.randomUUID();
    await db.insert(user).values({
      id,
      name,
      email: `${id}@exemple.ml`,
      tenantId: tenant.id,
      role,
    });
    return { userId: id, tenantId: tenant.id, role };
  };

  const admin = await mk("admin", "Admin");
  const agent = await mk("agent", "Agent Diarra");
  const requester = await mk("requester", "Demandeur Sow");
  const otherRequester = await mk("requester", "Demandeur Bah");

  const refs = await withTenant(tenant.id, async (tx) => {
    const [team] = await tx.insert(teams).values({ tenantId: tenant.id, name: "Support" }).returning();
    const [category] = await tx
      .insert(categories)
      .values({ tenantId: tenant.id, name: "Matériel" })
      .returning();
    return { teamId: team.id, categoryId: category.id };
  });

  return { tenantId: tenant.id, admin, agent, requester, otherRequester, ...refs };
}

export async function dropTenant(tenantId: string) {
  // Supprime tickets, utilisateurs et tout le reste en cascade.
  await getDb().delete(tenants).where(eq(tenants.id, tenantId));
}

export const pdf = (name = "capture.pdf", bytes = 1024) => ({
  filename: name,
  mimeType: "application/pdf",
  content: Buffer.alloc(bytes, 1),
});
