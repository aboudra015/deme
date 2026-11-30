import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { exportTicketsCsv, PERIODS, ReportError, type Period } from "@/server/reports";

/** Export CSV des tickets de la période : GET /app/reports/export?days=30 */
export async function GET(req: Request) {
  const me = await requireUser();
  if (!features(me.tenant.plan).reports) return new Response("Offre Essentiel ou Pro requise", { status: 403 });
  const d = Number(new URL(req.url).searchParams.get("days"));
  const days: Period = (PERIODS as readonly number[]).includes(d) ? (d as Period) : 30;
  try {
    const csv = await exportTicketsCsv({ userId: me.id, tenantId: me.tenant.id, role: me.role }, days);
    const date = new Date().toISOString().slice(0, 10);
    return new Response(csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="tickets-${me.tenant.slug}-${date}.csv"`,
        "cache-control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof ReportError) return new Response("Accès refusé", { status: 403 });
    throw err;
  }
}
