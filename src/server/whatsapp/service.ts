import { and, desc, eq, gt, isNotNull, ne } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { tenants, tickets, user, whatsappMessages, type tickets as ticketsTable } from "@/db/schema";
import { features } from "../billing/plans";
import { isAllowedMimeType, isStaff, MAX_ATTACHMENT_BYTES } from "../tickets/rules";
import { addComment, createTicket, type Actor, type FileInput } from "../tickets/service";
import { downloadMedia, sendWhatsAppTemplate, sendWhatsAppText, whatsappNumber } from "./client";
import { waText, type WaNotification } from "./templates";

/**
 * Canal WhatsApp : un numéro Demè partagé par toutes les structures. L'expéditeur est reconnu par son numéro
 * vérifié (colonne `user.phone`), qui désigne aussi sa structure. Un message crée un ticket ; une réponse
 * (message cité, « #42 … », ou suite d'une conversation de moins de 10 minutes) devient un commentaire.
 */

export class WhatsAppError extends Error {
  constructor(public code: "invalid_phone" | "phone_taken" | "not_available") {
    super(code);
    this.name = "WhatsAppError";
  }
}

type Ticket = typeof ticketsTable.$inferSelect;
type Locale = "fr" | "en";

/** Numéro au format international, chiffres seuls (« +223 70 00 00 00 » → « 22370000000 »). */
export function normalizePhone(raw: string): string | null {
  let s = raw.replace(/[\s().-]/g, "");
  if (s.startsWith("+")) s = s.slice(1);
  else if (s.startsWith("00")) s = s.slice(2);
  return /^[1-9]\d{9,14}$/.test(s) ? s : null;
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_TTL_MS = 30 * 60_000;
/** Messages successifs regroupés dans le même ticket (« Bonjour », puis la photo, puis l'explication). */
const CONVERSATION_WINDOW_MS = 10 * 60_000;
/** Fenêtre de service client WhatsApp : messages libres autorisés 24 h après le dernier message reçu. */
const SERVICE_WINDOW_MS = 24 * 3600_000;

function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `DEME-${[...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("")}`;
}

// ─── Profil : vérification du numéro ───────────────────────────────────────

export async function whatsappProfile(actor: Actor) {
  const [u] = await getDb()
    .select({
      phone: user.phone,
      notify: user.whatsappNotify,
      pendingPhone: user.pendingPhone,
      code: user.phoneCode,
      expiresAt: user.phoneCodeExpiresAt,
    })
    .from(user)
    .where(and(eq(user.id, actor.userId), eq(user.tenantId, actor.tenantId)));
  const pending = u?.pendingPhone && u.code && u.expiresAt && u.expiresAt > new Date();
  return {
    phone: u?.phone ?? null,
    notify: u?.notify ?? true,
    pending: pending ? { phone: u.pendingPhone!, code: u.code!, expiresAt: u.expiresAt! } : null,
    number: whatsappNumber(),
  };
}

/**
 * Étape 1 : la personne saisit son numéro ; Demè lui donne un code à envoyer DEPUIS ce numéro.
 * Le numéro n'est relié qu'à la réception du code (preuve qu'elle détient bien ce WhatsApp).
 */
export async function startPhoneVerification(actor: Actor, raw: string) {
  if (!whatsappNumber()) throw new WhatsAppError("not_available");
  const phone = normalizePhone(raw);
  if (!phone) throw new WhatsAppError("invalid_phone");
  const db = getDb();
  const [taken] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.phone, phone), ne(user.id, actor.userId)));
  if (taken) throw new WhatsAppError("phone_taken");
  const code = newCode();
  await db
    .update(user)
    .set({ pendingPhone: phone, phoneCode: code, phoneCodeExpiresAt: new Date(Date.now() + CODE_TTL_MS) })
    .where(and(eq(user.id, actor.userId), eq(user.tenantId, actor.tenantId)));
  return { phone, code };
}

export async function removePhone(actor: Actor) {
  await getDb()
    .update(user)
    .set({ phone: null, pendingPhone: null, phoneCode: null, phoneCodeExpiresAt: null })
    .where(and(eq(user.id, actor.userId), eq(user.tenantId, actor.tenantId)));
}

export async function setWhatsappNotify(actor: Actor, on: boolean) {
  await getDb()
    .update(user)
    .set({ whatsappNotify: on })
    .where(and(eq(user.id, actor.userId), eq(user.tenantId, actor.tenantId)));
}

// ─── Webhook entrant ───────────────────────────────────────────────────────

export type InboundWhatsApp = {
  id: string;
  from: string;
  name: string;
  type: string;
  text: string;
  media?: { id: string; mimeType: string; filename?: string };
  /** Message cité (« Répondre ») : identifiant du message auquel la personne répond. */
  contextId?: string;
};

type MetaMessage = {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  context?: { id?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  button?: { text?: string };
} & Partial<Record<"image" | "document" | "audio" | "video", { id?: string; mime_type?: string; caption?: string; filename?: string }>>;

type MetaWebhook = {
  entry?: {
    changes?: {
      field?: string;
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: { wa_id?: string; profile?: { name?: string } }[];
        messages?: MetaMessage[];
      };
    }[];
  }[];
};

/** Extrait les messages reçus d'un webhook Meta (les accusés de lecture/livraison sont ignorés). */
export function parseWebhook(raw: unknown, phoneNumberId: string | null): InboundWhatsApp[] {
  const out: InboundWhatsApp[] = [];
  for (const entry of (raw as MetaWebhook)?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (change.field !== "messages" || !v?.messages) continue;
      if (phoneNumberId && v.metadata?.phone_number_id && v.metadata.phone_number_id !== phoneNumberId) continue;
      for (const m of v.messages) {
        if (!m.id || !m.from) continue;
        const name = v.contacts?.find((c) => c.wa_id === m.from)?.profile?.name ?? "";
        const type = m.type ?? "unknown";
        const media = type === "image" || type === "document" || type === "audio" || type === "video" ? m[type] : undefined;
        out.push({
          id: m.id,
          from: m.from,
          name,
          type,
          text: m.text?.body ?? media?.caption ?? m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? m.button?.text ?? "",
          media: media?.id ? { id: media.id, mimeType: (media.mime_type ?? "").split(";")[0].trim(), filename: media.filename } : undefined,
          contextId: m.context?.id,
        });
      }
    }
  }
  return out;
}

export type InboundWhatsAppResult =
  | { status: "created" | "commented"; ticketNumber: number }
  | { status: "verified" | "code_invalid" | "phone_taken" | "unknown_sender" | "not_included" | "duplicate" | "ignored" | "rated" };

const SUPPORTED = new Set(["text", "image", "document", "audio", "video", "interactive", "button"]);
const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "video/mp4": "mp4",
};

async function recordMessage(
  tenantId: string,
  row: { waMessageId: string; direction: "in" | "out"; userId: string; ticketId?: string | null },
): Promise<string | null> {
  const [r] = await withTenant(tenantId, (tx) =>
    tx
      .insert(whatsappMessages)
      .values({ tenantId, ...row })
      .onConflictDoNothing()
      .returning({ id: whatsappMessages.id }),
  );
  return r?.id ?? null;
}

async function setMessageTicket(tenantId: string, rowId: string, ticketId: string) {
  await withTenant(tenantId, (tx) => tx.update(whatsappMessages).set({ ticketId }).where(eq(whatsappMessages.id, rowId)));
}

/** Réponse texte à l'expéditeur, enregistrée pour que ses réponses citées retrouvent le ticket. */
async function reply(to: string, text: string, ctx?: { tenantId: string; userId: string; ticketId?: string; replyTo?: string }) {
  const id = await sendWhatsAppText(to, text, ctx?.replyTo);
  if (id && ctx) await recordMessage(ctx.tenantId, { waMessageId: id, direction: "out", userId: ctx.userId, ticketId: ctx.ticketId });
}

async function verifyCode(msg: InboundWhatsApp, from: string, code: string): Promise<InboundWhatsAppResult> {
  const db = getDb();
  // Le code ne vaut que s'il est envoyé depuis le numéro saisi par la personne : impossible de relier le numéro d'un autre.
  const [u] = await db
    .select()
    .from(user)
    .where(and(eq(user.pendingPhone, from), eq(user.phoneCode, code), gt(user.phoneCodeExpiresAt, new Date())));
  if (!u?.tenantId) {
    await reply(from, `${waText("fr", "codeInvalid")}\n\n${waText("en", "codeInvalid")}`);
    return { status: "code_invalid" };
  }
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, u.tenantId));
  const locale: Locale = tenant?.locale ?? "fr";
  const [taken] = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.phone, from), ne(user.id, u.id)));
  if (taken) {
    await reply(from, waText(locale, "phoneTaken"));
    return { status: "phone_taken" };
  }
  await db
    .update(user)
    .set({ phone: from, whatsappNotify: true, pendingPhone: null, phoneCode: null, phoneCodeExpiresAt: null })
    .where(eq(user.id, u.id));
  // Ouvre la fenêtre de 24 h : le message de confirmation est un message libre.
  await recordMessage(u.tenantId, { waMessageId: msg.id, direction: "in", userId: u.id });
  await reply(from, waText(locale, "verified", { tenant: tenant?.name ?? "" }), { tenantId: u.tenantId, userId: u.id, replyTo: msg.id });
  return { status: "verified" };
}

function titleFrom(text: string, name: string, locale: Locale) {
  const first = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  // Une simple salutation ne fait pas un bon titre : l'agent le verra dans la description.
  if (first.length >= 12) return first.length > 120 ? `${first.slice(0, 117)}…` : first;
  return `${locale === "fr" ? "Message WhatsApp de" : "WhatsApp message from"} ${name}`.slice(0, 200);
}

/** Traite un message reçu. Ne lève pas d'erreur pour une entrée inattendue : renvoie un statut. */
export async function processInboundWhatsApp(msg: InboundWhatsApp): Promise<InboundWhatsAppResult> {
  const from = normalizePhone(msg.from);
  if (!from) return { status: "ignored" };
  if (msg.type === "reaction") return { status: "ignored" };

  const code = /\bDEME-([A-Z0-9]{6})\b/i.exec(msg.text);
  if (code) return verifyCode(msg, from, `DEME-${code[1].toUpperCase()}`);

  const db = getDb();
  const [u] = await db.select().from(user).where(eq(user.phone, from));
  if (!u?.tenantId) {
    await reply(from, `${waText("fr", "unknownNumber")}\n\n${waText("en", "unknownNumber")}`);
    return { status: "unknown_sender" };
  }
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, u.tenantId));
  if (!tenant) return { status: "ignored" };
  const locale: Locale = tenant.locale;
  const actor: Actor = { userId: u.id, tenantId: tenant.id, role: u.role };
  const ctx = { tenantId: tenant.id, userId: u.id };

  if (!features(tenant.plan).whatsapp) {
    await reply(from, waText(locale, "notIncluded"));
    return { status: "not_included" };
  }

  // Meta rejoue un webhook non acquitté : le même message n'est traité qu'une fois.
  const rowId = await recordMessage(tenant.id, { waMessageId: msg.id, direction: "in", userId: u.id });
  if (!rowId) return { status: "duplicate" };

  // « 5 » ou « 4 très bien » après une résolution : c'est une note de satisfaction, pas un nouveau ticket.
  if (msg.type === "text") {
    const { answerSurveyByWhatsApp } = await import("../satisfaction");
    const rating = await answerSurveyByWhatsApp(actor, msg.text);
    if (rating) {
      await reply(from, waText(locale, "surveyThanks", { rating }), { ...ctx, replyTo: msg.id });
      return { status: "rated" };
    }
  }

  if (!SUPPORTED.has(msg.type)) {
    await reply(from, waText(locale, "unsupported"), { ...ctx, replyTo: msg.id });
    return { status: "ignored" };
  }

  let body = msg.text.trim();
  const attachments: FileInput[] = [];
  if (msg.media) {
    const file = await downloadMedia(msg.media.id, MAX_ATTACHMENT_BYTES);
    const mime = file?.mimeType || msg.media.mimeType;
    if (file && isAllowedMimeType(mime)) {
      const ext = EXTENSIONS[mime] ?? "bin";
      const filename = msg.media.filename || `${msg.type === "audio" ? "message-vocal" : `whatsapp-${msg.type}`}-${Date.now()}.${ext}`;
      attachments.push({ filename: filename.slice(0, 200), mimeType: mime, content: file.content });
    } else {
      body = `${body}\n${locale === "fr" ? "[Pièce jointe non reçue : type ou taille non accepté]" : "[Attachment not received: type or size not accepted]"}`.trim();
    }
  }
  if (!body && attachments.length === 0) return { status: "ignored" };

  // Ticket visé : message cité, « #42 … », ou suite immédiate de la conversation en cours.
  let explicit = false;
  let target: Ticket | undefined;
  const ref = /^#(\d{1,9})\b[\s:,-]*/.exec(body);
  await withTenant(tenant.id, async (tx) => {
    if (msg.contextId) {
      const [m] = await tx
        .select({ ticketId: whatsappMessages.ticketId })
        .from(whatsappMessages)
        .where(and(eq(whatsappMessages.waMessageId, msg.contextId), isNotNull(whatsappMessages.ticketId)));
      if (m?.ticketId) {
        [target] = await tx.select().from(tickets).where(eq(tickets.id, m.ticketId));
        explicit = true;
      }
    }
    if (!target && ref) {
      [target] = await tx.select().from(tickets).where(eq(tickets.number, Number(ref[1])));
      if (target) {
        explicit = true;
        body = body.slice(ref[0].length).trim();
      }
    }
    if (!target) {
      const [recent] = await tx
        .select({ ticketId: whatsappMessages.ticketId })
        .from(whatsappMessages)
        .where(
          and(
            eq(whatsappMessages.userId, u.id),
            eq(whatsappMessages.direction, "in"),
            isNotNull(whatsappMessages.ticketId),
            ne(whatsappMessages.id, rowId),
            gt(whatsappMessages.createdAt, new Date(Date.now() - CONVERSATION_WINDOW_MS)),
          ),
        )
        .orderBy(desc(whatsappMessages.createdAt))
        .limit(1);
      if (recent?.ticketId) [target] = await tx.select().from(tickets).where(eq(tickets.id, recent.ticketId));
    }
  });

  const visible = target && (isStaff(actor.role) || target.requesterId === actor.userId);
  if (target && visible && target.status !== "closed" && target.status !== "cancelled") {
    await addComment(actor, target.id, { body: body.slice(0, 20_000), attachments });
    await setMessageTicket(tenant.id, rowId, target.id);
    return { status: "commented", ticketNumber: target.number };
  }

  const ticket = await createTicket(actor, {
    type: "incident",
    title: titleFrom(body, u.name, locale),
    description: body.slice(0, 20_000),
    attachments,
    channel: "whatsapp",
  });
  await setMessageTicket(tenant.id, rowId, ticket.id);
  const closedNote = explicit && target && visible ? `${waText(locale, "ticketClosed", { number: target.number })}\n` : "";
  await reply(from, closedNote + waText(locale, "created", { number: ticket.number, title: ticket.title }), {
    ...ctx,
    ticketId: ticket.id,
    replyTo: msg.id,
  });
  return { status: "created", ticketNumber: ticket.number };
}

// ─── Notifications sortantes ───────────────────────────────────────────────

/**
 * Relaie une notification de ticket sur WhatsApp si la personne a relié son numéro et ne l'a pas désactivé.
 * Dans les 24 h qui suivent son dernier message : message libre. Sinon : modèle approuvé (WHATSAPP_TEMPLATE),
 * ou rien si aucun modèle n'est configuré (l'email part de toute façon).
 */
export async function notifyWhatsApp(
  tenant: { id: string; plan: Parameters<typeof features>[0]; locale: Locale },
  recipientId: string,
  name: WaNotification,
  ticket: Ticket,
  vars: Record<string, string | number>,
) {
  try {
    if (!features(tenant.plan).whatsapp || !whatsappNumber()) return;
    const [u] = await getDb()
      .select({ phone: user.phone, notify: user.whatsappNotify })
      .from(user)
      .where(and(eq(user.id, recipientId), eq(user.tenantId, tenant.id)));
    if (!u?.phone || !u.notify) return;

    const text = waText(tenant.locale, name, { ...vars, body: String(vars.body ?? "").slice(0, 1000) });
    const [last] = await withTenant(tenant.id, (tx) =>
      tx
        .select({ at: whatsappMessages.createdAt })
        .from(whatsappMessages)
        .where(and(eq(whatsappMessages.userId, recipientId), eq(whatsappMessages.direction, "in")))
        .orderBy(desc(whatsappMessages.createdAt))
        .limit(1),
    );
    const inWindow = !!last && Date.now() - last.at.getTime() < SERVICE_WINDOW_MS;
    const template = process.env.WHATSAPP_TEMPLATE;
    let id: string | null = null;
    if (inWindow) id = await sendWhatsAppText(u.phone, text);
    else if (template) id = await sendWhatsAppTemplate(u.phone, template, tenant.locale, [`#${ticket.number}`, text]);
    if (id) await recordMessage(tenant.id, { waMessageId: id, direction: "out", userId: recipientId, ticketId: ticket.id });
  } catch (err) {
    // Une notification ne fait jamais échouer l'action.
    console.error("Notification WhatsApp impossible", err);
  }
}
