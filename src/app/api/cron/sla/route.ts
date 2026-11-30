import { timingSafeEqual } from "node:crypto";
import { runSlaCheck } from "@/server/sla/service";

/**
 * Déclenchement de la surveillance SLA par un planificateur externe (alternative à `pnpm sla:check`).
 * En-tête requis : Authorization: Bearer <CRON_SECRET>
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const ok = secret.length >= 16 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return new Response("Non autorisé", { status: 401 });
  return Response.json(await runSlaCheck());
}
