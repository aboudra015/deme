import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { isStaff } from "@/server/tickets/rules";

/** Pages du parc : agents et admins d'une offre qui inclut le parc. */
export async function requireAssetsAccess() {
  const me = await requireUser();
  if (!isStaff(me.role)) redirect("/app");
  if (!features(me.tenant.plan).assets) redirect(me.role === "admin" ? "/app/billing" : "/app");
  return { me, actor: { userId: me.id, tenantId: me.tenant.id, role: me.role } };
}
