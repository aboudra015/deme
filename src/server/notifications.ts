import { eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tenants, user, type tickets } from "@/db/schema";
import { appUrl, sendMail, supportAddress } from "./mail/mailer";
import { render, type TemplateName } from "./mail/templates";

/**
 * Notifications email liées aux tickets. Appelées APRÈS la validation de la transaction,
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

export async function notifyResolved(ticket: Ticket) {
  await send(ticket.tenantId, ticket.requesterId, "resolved", ticket);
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
