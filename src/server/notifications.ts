import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tenants, user, type tickets } from "@/db/schema";
import { appUrl, sendMail, supportAddress } from "./mail/mailer";
import { render, type TemplateName } from "./mail/templates";
import { WA_NOTIFICATIONS, waText, type WaNotification } from "./whatsapp/templates";

/**
 * Notifications email (et WhatsApp si la personne a relié son numéro) liées aux tickets. Appelées APRÈS la validation de la transaction,
 * elles ne font jamais échouer l'action (sendMail journalise les erreurs).
 */
type Ticket = typeof tickets.$inferSelect;

async function context(tenantId: string, userIds: (string | null | undefined)[]) {
  const ids = [...new Set(userIds.filter(Boolean) as string[])];
  const db = getDb();
  const [[tenant], people] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, tenantId)),
    ids.length
      ? db
          .select({ id: user.id, name: user.name, email: user.email, tenantId: user.tenantId })
          .from(user)
          .where(inArray(user.id, ids))
      : Promise.resolve([]),
  ]);
  // Garde-fou : on n'écrit qu'aux personnes de la structure du ticket.
  const byId = new Map(people.filter((p) => p.tenantId === tenantId).map((p) => [p.id, p]));
  return { tenant, byId };
}

async function send(
  tenantId: string,
  recipientId: string | null | undefined,
  template: TemplateName,
  ticket: Ticket,
  extra: Record<string, string | number> = {},
  others: (string | null | undefined)[] = [],
) {
  if (!recipientId) return;
  const { tenant, byId } = await context(tenantId, [recipientId, ...others]);
  const to = byId.get(recipientId);
  if (!tenant || !to) return;
  const { subject, text } = render(tenant.locale, template, {
    name: to.name,
    tenant: tenant.name,
    number: ticket.number,
    title: ticket.title,
    priority: `P${ticket.priority}`,
    url: appUrl(`/app/tickets/${ticket.number}`),
    ...extra,
  });
  await sendMail({ to: to.email, subject, text, replyTo: supportAddress(tenant.slug) });
  if ((WA_NOTIFICATIONS as readonly string[]).includes(template)) {
    // Import différé : le service WhatsApp dépend lui-même du service des tickets.
    const { notifyWhatsApp } = await import("./whatsapp/service");
    await notifyWhatsApp(tenant, recipientId, template as WaNotification, ticket, {
      name: to.name,
      tenant: tenant.name,
      number: ticket.number,
      title: ticket.title,
      priority: `P${ticket.priority}`,
      url: appUrl(`/app/tickets/${ticket.number}`),
      ...extra,
      // Sur WhatsApp, l'enquête se fait par un chiffre en réponse, pas par un lien.
      survey: extra.surveyWa ?? "",
    });
  }
}

export async function notifyTicketCreated(ticket: Ticket) {
  await send(ticket.tenantId, ticket.requesterId, "ticketCreated", ticket);
  if (ticket.assigneeId && ticket.assigneeId !== ticket.requesterId) {
    await send(ticket.tenantId, ticket.assigneeId, "assigned", ticket);
  }
}

export async function notifyAssigned(ticket: Ticket, actorId: string) {
  if (ticket.assigneeId && ticket.assigneeId !== actorId) {
    await send(ticket.tenantId, ticket.assigneeId, "assigned", ticket);
  }
}

const SURVEY_LINE = {
  fr: "\n\nVotre avis compte : notez notre intervention en un clic : {url}",
  en: "\n\nYour feedback matters: rate our work in one click: {url}",
} as const;

/** Résolution → demandeur, avec l'enquête de satisfaction si la structure l'envoie. */
export async function notifyResolved(ticket: Ticket) {
  const { prepareSurvey } = await import("./satisfaction");
  const token = await prepareSurvey(ticket);
  let survey = "";
  let surveyWa = "";
  if (token) {
    const [tenant] = await getDb().select({ locale: tenants.locale }).from(tenants).where(eq(tenants.id, ticket.tenantId));
    const locale = tenant?.locale ?? "fr";
    survey = SURVEY_LINE[locale].replace("{url}", appUrl(`/survey/${token}`));
    surveyWa = waText(locale, "surveyAsk");
  }
  await send(ticket.tenantId, ticket.requesterId, "resolved", ticket, { survey, surveyWa });
}

export async function notifyApprovalRequested(ticket: Ticket, approverId: string) {
  const { byId } = await context(ticket.tenantId, [ticket.requesterId]);
  await send(ticket.tenantId, approverId, "approvalRequested", ticket, {
    requester: byId.get(ticket.requesterId)?.name ?? "",
  });
}

export async function notifyApprovalDecided(ticket: Ticket, decision: "approved" | "rejected", deciderId: string, comment: string) {
  const { byId } = await context(ticket.tenantId, [deciderId]);
  await send(ticket.tenantId, ticket.requesterId, decision, ticket, {
    author: byId.get(deciderId)?.name ?? "",
    body: comment || "—",
  });
}

/** Réponse publique d'un agent → demandeur ; message du demandeur → agent affecté. */
export async function notifyComment(ticket: Ticket, authorId: string, body: string, isInternal: boolean) {
  if (isInternal) return;
  const { byId } = await context(ticket.tenantId, [authorId]);
  const author = byId.get(authorId)?.name ?? "";
  if (authorId === ticket.requesterId) {
    if (ticket.assigneeId) await send(ticket.tenantId, ticket.assigneeId, "requesterReply", ticket, { author, body });
  } else {
    await send(ticket.tenantId, ticket.requesterId, "staffReply", ticket, { author, body });
  }
}

// ─── SLA ───────────────────────────────────────────────────────────────────

const KIND_LABEL = {
  fr: { response: "prise en charge", resolution: "résolution" },
  en: { response: "response", resolution: "resolution" },
} as const;

/**
 * Alerte à 75 % → agent affecté (ou administrateurs si personne n'est affecté).
 * Dépassement → agent affecté ET administrateurs (escalade).
 */
export async function notifySla(alert: {
  tenantId: string;
  ticket: Ticket;
  kind: "response" | "resolution";
  level: "warning" | "breached";
}) {
  const { ticket } = alert;
  const db = getDb();
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, alert.tenantId));
  if (!tenant) return;
  const admins = await db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.tenantId, alert.tenantId), eq(user.role, "admin")));

  const recipients = new Set<string>();
  if (ticket.assigneeId) recipients.add(ticket.assigneeId);
  if (alert.level === "breached" || !ticket.assigneeId) for (const a of admins) recipients.add(a.id);

  const { byId } = await context(alert.tenantId, [ticket.assigneeId]);
  const due = alert.kind === "response" ? ticket.responseDueAt : ticket.resolutionDueAt;
  const dueText = due
    ? new Intl.DateTimeFormat(tenant.locale === "fr" ? "fr-FR" : "en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: tenant.timezone,
      }).format(due)
    : "";
  for (const id of recipients) {
    await send(alert.tenantId, id, alert.level === "warning" ? "slaWarning" : "slaBreached", ticket, {
      kind: KIND_LABEL[tenant.locale][alert.kind],
      due: dueText,
      assignee: (ticket.assigneeId && byId.get(ticket.assigneeId)?.name) || "—",
    });
  }
}
