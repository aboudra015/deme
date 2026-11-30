import { sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { appVersion, isSovereign } from "@/server/edition";

/**
 * Santé du service (Docker HEALTHCHECK, Render, supervision) : 200 si la base répond, 503 sinon.
 * Publique et sans aucune donnée de client.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const started = Date.now();
  try {
    await getDb().execute(sql`select 1`);
    return Response.json(
      { status: "ok", version: appVersion(), edition: isSovereign() ? "souverain" : "saas", db_ms: Date.now() - started },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return Response.json({ status: "error", version: appVersion() }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
