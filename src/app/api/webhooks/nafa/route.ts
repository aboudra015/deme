import { handleNafaWebhook } from "@/server/billing/service";

/**
 * Webhooks de Nafa Billing (facture créée / payée, impayé, résiliation).
 * URL à déclarer dans Nafa (Paramètres > webhook_url) : https://<domaine>/api/webhooks/nafa
 * Signature vérifiée avec NAFA_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const ok = await handleNafaWebhook(raw, req.headers.get("x-nafa-signature"));
  if (!ok) return new Response("Signature invalide", { status: 401 });
  return Response.json({ received: true });
}
