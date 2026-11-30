import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Client WhatsApp (API Cloud de Meta). Pilote choisi par WHATSAPP_DRIVER :
 * - « log »    (défaut) : écrit les messages dans la console — développement ;
 * - « cloud »  : API Cloud (WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID) ;
 * - « memory » : garde les messages en mémoire — tests.
 * Un échec d'envoi n'interrompt jamais l'action : il est journalisé et la fonction renvoie null.
 */

export type WhatsAppSent =
  | { id: string; kind: "text"; to: string; text: string; replyTo?: string }
  | { id: string; kind: "template"; to: string; template: string; language: string; params: string[] };

export const sentWhatsApp: WhatsAppSent[] = [];
/** Médias simulés pour les tests (pilote « memory »). */
export const fakeMedia = new Map<string, { mimeType: string; content: Buffer }>();

type Driver = "log" | "cloud" | "memory";
function driver(): Driver {
  const d = process.env.WHATSAPP_DRIVER;
  return d === "cloud" || d === "memory" ? d : "log";
}

const graph = (path: string) => `https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || "v23.0"}/${path}`;

function credentials() {
  const token = process.env.WHATSAPP_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) throw new Error("WHATSAPP_TOKEN et WHATSAPP_PHONE_NUMBER_ID sont requis");
  return { token, phoneId };
}

/** Numéro WhatsApp de Demè affiché aux utilisateurs (chiffres seuls), ou null si le canal n'est pas proposé. */
export function whatsappNumber(): string | null {
  const n = (process.env.WHATSAPP_DISPLAY_NUMBER ?? "").replace(/\D/g, "");
  return n.length >= 8 ? n : null;
}

/** Identifiant du numéro Demè dans Meta : les webhooks d'un autre numéro sont ignorés. */
export function ourPhoneNumberId(): string | null {
  return process.env.WHATSAPP_PHONE_NUMBER_ID || null;
}

async function postMessage(payload: Record<string, unknown>): Promise<string> {
  const { token, phoneId } = credentials();
  const res = await fetch(graph(`${phoneId}/messages`), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
  });
  const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok || !body.messages?.[0]?.id) throw new Error(`WhatsApp ${res.status} : ${body.error?.message ?? "réponse inattendue"}`);
  return body.messages[0].id;
}

const localId = () => `wamid.local-${crypto.randomUUID()}`;

/** Message libre : autorisé seulement dans les 24 h qui suivent le dernier message de la personne. */
export async function sendWhatsAppText(to: string, text: string, replyTo?: string): Promise<string | null> {
  const body = text.slice(0, 4000);
  try {
    switch (driver()) {
      case "memory": {
        const id = localId();
        sentWhatsApp.push({ id, kind: "text", to, text: body, replyTo });
        return id;
      }
      case "cloud":
        return await postMessage({
          to,
          type: "text",
          text: { body, preview_url: false },
          ...(replyTo ? { context: { message_id: replyTo } } : {}),
        });
      default:
        console.info(`[whatsapp] → +${to}\n${body}\n`);
        return localId();
    }
  } catch (err) {
    console.error("Échec d'envoi WhatsApp", err);
    return null;
  }
}

/**
 * Modèle approuvé par Meta (catégorie « utilité ») : seul moyen d'écrire en dehors de la fenêtre de 24 h.
 * Les paramètres ne peuvent contenir ni retour à la ligne ni tabulation : ils sont aplatis.
 */
export async function sendWhatsAppTemplate(to: string, template: string, language: string, params: string[]): Promise<string | null> {
  const flat = params.map((p) => p.replace(/\s+/g, " ").trim().slice(0, 900) || "—");
  try {
    switch (driver()) {
      case "memory": {
        const id = localId();
        sentWhatsApp.push({ id, kind: "template", to, template, language, params: flat });
        return id;
      }
      case "cloud":
        return await postMessage({
          to,
          type: "template",
          template: {
            name: template,
            language: { code: language },
            components: [{ type: "body", parameters: flat.map((text) => ({ type: "text", text })) }],
          },
        });
      default:
        console.info(`[whatsapp] → +${to} (modèle ${template}/${language}) ${flat.join(" | ")}\n`);
        return localId();
    }
  } catch (err) {
    console.error("Échec d'envoi WhatsApp (modèle)", err);
    return null;
  }
}

/** Télécharge un média reçu (photo, document, note vocale). Refuse au-delà de `maxBytes`. */
export async function downloadMedia(mediaId: string, maxBytes: number): Promise<{ mimeType: string; content: Buffer } | null> {
  try {
    if (driver() === "memory") {
      const m = fakeMedia.get(mediaId);
      return m && m.content.byteLength <= maxBytes ? m : null;
    }
    if (driver() !== "cloud") return null;
    const { token } = credentials();
    const meta = await fetch(graph(encodeURIComponent(mediaId)), { headers: { Authorization: `Bearer ${token}` } });
    if (!meta.ok) throw new Error(`WhatsApp média ${meta.status}`);
    const info = (await meta.json()) as { url?: string; mime_type?: string; file_size?: number };
    if (!info.url || (info.file_size ?? 0) > maxBytes) return null;
    const file = await fetch(info.url, { headers: { Authorization: `Bearer ${token}` } });
    if (!file.ok) throw new Error(`WhatsApp média ${file.status}`);
    const content = Buffer.from(await file.arrayBuffer());
    if (content.byteLength > maxBytes) return null;
    return { mimeType: (info.mime_type ?? "application/octet-stream").split(";")[0].trim(), content };
  } catch (err) {
    console.error("Échec de téléchargement d'un média WhatsApp", err);
    return null;
  }
}

/** Signature Meta : HMAC-SHA256 du corps brut, clé = secret de l'application, en-tête « sha256=<hex> ». */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  const given = Buffer.from(header.slice(7), "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}
