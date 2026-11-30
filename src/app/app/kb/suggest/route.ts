import { requireUser } from "@/lib/session";
import { suggestArticles } from "@/server/kb";

/** Suggestions d'articles pendant la saisie d'un ticket : GET /app/kb/suggest?q=… */
export async function GET(req: Request) {
  const me = await requireUser();
  const q = (new URL(req.url).searchParams.get("q") ?? "").slice(0, 200);
  const items = await suggestArticles({ userId: me.id, tenantId: me.tenant.id, role: me.role }, q);
  return Response.json(items, { headers: { "cache-control": "private, no-store" } });
}
