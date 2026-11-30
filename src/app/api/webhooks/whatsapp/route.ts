import { after } from "next/server";
import { ourPhoneNumberId, verifyMetaSignature } from "@/server/whatsapp/client";
import { parseWebhook, processInboundWhatsApp } from "@/server/whatsapp/service";

/**
 * Webhook WhatsApp (API Cloud de Meta). URL à déclarer dans l'application Meta (WhatsApp > Configuration) :
 * https://<domaine>/api/webhooks/whatsapp, jeton de vérification = WHATSAPP_VERIFY_TOKEN, champ « messages ».
 */

/** Poignée de main de Meta à l'enregistrement de l'URL. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (token && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === token) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Interdit", { status: 403 });
}

export async function POST(req: Request) {
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) return new Response("WhatsApp non configuré", { status: 503 });
  const raw = await req.text();
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), secret)) {
    return new Response("Signature invalide", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("JSON invalide", { status: 400 });
  }
  const messages = parseWebhook(body, ourPhoneNumberId());
  // Meta attend une réponse rapide : le traitement (téléchargement des médias, ticket, réponse) se fait ensuite.
  // Les doublons d'un éventuel renvoi sont écartés par l'identifiant du message.
  after(async () => {
    for (const m of messages) {
      try {
        await processInboundWhatsApp(m);
      } catch (err) {
        console.error("Message WhatsApp non traité", m.id, err);
      }
    }
  });
  return Response.json({ received: true });
}
