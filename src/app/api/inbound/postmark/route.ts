import { timingSafeEqual } from "node:crypto";
import { parsePostmark, processInboundEmail } from "@/server/inbound-email";

/**
 * Webhook « Inbound » de Postmark. URL à déclarer dans Postmark :
 *   https://<domaine>/api/inbound/postmark?token=<INBOUND_EMAIL_SECRET>
 * (ou en authentification basique, le secret comme mot de passe).
 */
function authorized(req: Request): boolean {
  const secret = process.env.INBOUND_EMAIL_SECRET;
  if (!secret || secret.length < 16) return false;
  const url = new URL(req.url);
  let given = url.searchParams.get("token") ?? "";
  const auth = req.headers.get("authorization");
  if (!given && auth?.startsWith("Basic ")) {
    given = Buffer.from(auth.slice(6), "base64").toString().split(":").slice(1).join(":");
  }
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: Request) {
  if (!authorized(req)) return new Response("Non autorisé", { status: 401 });
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return new Response("JSON invalide", { status: 400 });
  }
  const result = await processInboundEmail(parsePostmark(payload));
  // 200 même quand l'email est ignoré : Postmark ne doit pas le renvoyer en boucle.
  return Response.json(result);
}
