import { and, eq } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { tenants, tickets, user } from "@/db/schema";
import { isAllowedMimeType, isStaff, MAX_ATTACHMENT_BYTES } from "./tickets/rules";
import { addComment, createTicket, type Actor, type FileInput } from "./tickets/service";

/**
 * Réception d'emails : un email envoyé à l'adresse de support d'une structure crée un ticket ;
 * une réponse dont le sujet contient « [#42] » devient un commentaire du ticket 42.
 */

export type InboundEmail = {
  from: { email: string; name: string };
  /** Toutes les adresses destinataires (To, Cc, destinataire d'origine). */
  recipients: string[];
  /** Partie après le « + » de l'adresse, fournie par Postmark : le slug de la structure. */
  mailboxHash?: string;
  subject: string;
  text: string;
  /** Réponse sans le texte cité, quand le fournisseur sait l'extraire. */
  strippedReply?: string;
  autoSubmitted?: boolean;
  attachments: FileInput[];
};

export type InboundResult =
  | { status: "created"; ticketNumber: number }
  | { status: "commented"; ticketNumber: number }
  | { status: "ignored"; reason: "unknown_tenant" | "auto_reply" | "sender_other_tenant" | "empty" };

// ─── Adaptateur Postmark ───────────────────────────────────────────────────

type PostmarkAddress = { Email?: string; Name?: string; MailboxHash?: string };
type PostmarkInbound = {
  FromFull?: PostmarkAddress;
  From?: string;
  FromName?: string;
  ToFull?: PostmarkAddress[];
  CcFull?: PostmarkAddress[];
  OriginalRecipient?: string;
  MailboxHash?: string;
  Subject?: string;
  TextBody?: string;
  StrippedTextReply?: string;
  Headers?: { Name: string; Value: string }[];
  Attachments?: { Name?: string; Content?: string; ContentType?: string }[];
};

export function parsePostmark(raw: unknown): InboundEmail {
  const p = (raw ?? {}) as PostmarkInbound;
  const header = (name: string) =>
    p.Headers?.find((h) => h.Name?.toLowerCase() === name.toLowerCase())?.Value?.toLowerCase();
  const auto = header("auto-submitted");
  return {
    from: {
      email: (p.FromFull?.Email ?? p.From ?? "").trim().toLowerCase(),
      name: (p.FromFull?.Name ?? p.FromName ?? "").trim(),
    },
    recipients: [
      ...(p.ToFull ?? []).map((a) => a.Email ?? ""),
      ...(p.CcFull ?? []).map((a) => a.Email ?? ""),
      p.OriginalRecipient ?? "",
    ]
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    mailboxHash: p.MailboxHash || p.ToFull?.find((a) => a.MailboxHash)?.MailboxHash || undefined,
    subject: (p.Subject ?? "").trim(),
    text: p.TextBody ?? "",
    strippedReply: p.StrippedTextReply || undefined,
    autoSubmitted: (auto !== undefined && auto !== "no") || header("x-autoreply") !== undefined,
    attachments: (p.Attachments ?? [])
      .filter((a) => a.Content)
      .map((a) => ({
        filename: a.Name || "piece-jointe",
        mimeType: (a.ContentType || "application/octet-stream").split(";")[0].trim(),
        content: Buffer.from(a.Content!, "base64"),
      })),
  };
}

// ─── Traitement ────────────────────────────────────────────────────────────

/** Retire le texte cité d'une réponse (« Le … a écrit : », « On … wrote: », lignes « > »). */
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*(le .+a écrit\s*:|on .+wrote:|-----\s*original message|de\s*:.+|from:.+)\s*$/i.test(line)) break;
    if (/^\s*>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

export function cleanSubject(subject: string): string {
  let s = subject;
  for (let i = 0; i < 5; i++) s = s.replace(/^\s*(re|tr|fw|fwd|réf)\s*:\s*/i, "");
  return s.replace(/\[#\d+\]/g, "").replace(/\s+/g, " ").trim();
}

async function findTenant(mail: InboundEmail) {
  const candidates = new Set<string>();
  if (mail.mailboxHash) candidates.add(mail.mailboxHash.toLowerCase());
  for (const r of mail.recipients) {
    const local = r.split("@")[0] ?? "";
    const plus = local.split("+")[1];
    if (plus) candidates.add(plus);
  }
  for (const slug of candidates) {
    const [t] = await getDb().select().from(tenants).where(eq(tenants.slug, slug));
    if (t) return t;
  }
  return null;
}

/** L'expéditeur dans la structure ; un inconnu devient un « contact » demandeur (sans compte). */
async function findOrCreateSender(tenantId: string, from: InboundEmail["from"]): Promise<Actor | null> {
  const db = getDb();
  const [existing] = await db.select().from(user).where(eq(user.email, from.email));
  if (existing) {
    if (existing.tenantId !== tenantId) return null;
    return { userId: existing.id, tenantId, role: existing.role };
  }
  const id = crypto.randomUUID();
  await db.insert(user).values({
    id,
    name: from.name || from.email.split("@")[0],
    email: from.email,
    tenantId,
    role: "requester",
  });
  return { userId: id, tenantId, role: "requester" };
}

const MAX_EMAIL_ATTACHMENTS = 5;

function acceptableAttachments(files: FileInput[]) {
  return files
    .filter((f) => f.content.byteLength <= MAX_ATTACHMENT_BYTES && isAllowedMimeType(f.mimeType))
    .slice(0, MAX_EMAIL_ATTACHMENTS);
}

export async function processInboundEmail(mail: InboundEmail): Promise<InboundResult> {
  const ourAddress = process.env.MAIL_FROM?.toLowerCase();
  if (mail.autoSubmitted || (ourAddress && mail.from.email && ourAddress.includes(mail.from.email))) {
    return { status: "ignored", reason: "auto_reply" };
  }
  if (!mail.from.email.includes("@")) return { status: "ignored", reason: "empty" };

  const tenant = await findTenant(mail);
  if (!tenant) return { status: "ignored", reason: "unknown_tenant" };

  const actor = await findOrCreateSender(tenant.id, mail.from);
  if (!actor) return { status: "ignored", reason: "sender_other_tenant" };

  const attachments = acceptableAttachments(mail.attachments);

  // Réponse à un ticket existant, encore ouvert, que l'expéditeur a le droit de voir.
  const ref = /\[#(\d+)\]/.exec(mail.subject);
  if (ref) {
    const number = Number(ref[1]);
    const target = await withTenant(tenant.id, async (tx) => {
      const [t] = await tx.select().from(tickets).where(and(eq(tickets.number, number)));
      return t;
    });
    const visible = target && (isStaff(actor.role) || target.requesterId === actor.userId);
    if (visible && target.status !== "closed" && target.status !== "cancelled") {
      const body = (mail.strippedReply ?? stripQuotedReply(mail.text)).trim();
      if (!body && attachments.length === 0) return { status: "ignored", reason: "empty" };
      await addComment(actor, target.id, { body: body.slice(0, 20_000), attachments });
      return { status: "commented", ticketNumber: target.number };
    }
  }

  const title = cleanSubject(mail.subject).slice(0, 200);
  const ticket = await createTicket(actor, {
    type: "incident",
    title: title.length >= 3 ? title : `Email de ${mail.from.name || mail.from.email}`.slice(0, 200),
    description: mail.text.trim().slice(0, 20_000),
    attachments,
    channel: "email",
  });
  return { status: "created", ticketNumber: ticket.number };
}
