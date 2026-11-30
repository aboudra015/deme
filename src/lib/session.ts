import "server-only";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/db/client";
import { ROLES, tenants, type Role } from "@/db/schema";
import { getAuth } from "@/lib/auth";

export type CurrentUser = {
  id: string;
  name: string;
  email: string;
  role: Role;
  tenant: typeof tenants.$inferSelect;
};

/**
 * Couche d'accès : renvoie l'utilisateur connecté et sa structure, ou redirige vers /login.
 * À appeler dans chaque page, action serveur et route protégée (ne jamais se fier au client).
 */
export const requireUser = cache(async (): Promise<CurrentUser> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect("/login");

  const { user } = session;
  const tenantId = (user as { tenantId?: string | null }).tenantId;
  if (!tenantId) redirect("/login");

  const [tenant] = await getDb().select().from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant) redirect("/login");

  const rawRole = (user as { role?: string }).role;
  const role: Role = (ROLES as readonly string[]).includes(rawRole ?? "") ? (rawRole as Role) : "requester";

  return { id: user.id, name: user.name, email: user.email, role, tenant };
});
