import { openApiSpec } from "@/server/api/openapi";
import { appUrl } from "@/server/mail/mailer";

/** Description OpenAPI 3.1 de l'API (publique : elle ne contient aucune donnée). */
export function GET() {
  return Response.json(openApiSpec(appUrl("/api/v1")), { headers: { "Cache-Control": "public, max-age=3600" } });
}
