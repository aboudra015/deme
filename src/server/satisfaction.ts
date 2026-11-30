import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gte, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { satisfactionSurveys, tenants, tickets, user, type tickets as ticketsTable } from "@/db/schema";
import { features } from "./billing/plans";
import { isStaff } from "./tickets/rules";
import type { Actor } from "./tickets/service";
import { emitEvent } from "./webhooks";

/**
 * Enquêtes de satisfaction (CSAT) : à la résolution d'un ticket, le demandeur reçoit un lien (email) ou une
 * question (WhatsApp) pour noter l'intervention de 1 à 5. Le lien fonctionne sans connexion : il porte
 * l'identifiant de la structure et un secret aléatoire, dont seule l'empreinte est stockée.
 */

export class SurveyError extends Error {
  constructor(public code: "not_found" | "invalid" | "expired") {
    super(code);
    this.name = "SurveyError";
  }
}

type Ticket = typeof ticketsTable.$inferSelect;

/** On peut répondre (ou corriger sa réponse) pendant 30 jours. */
const ANSWER_WINDOW_MS = 30 * 24 * 3600_000;
/** Un chiffre envoyé sur WhatsApp vaut note s'il arrive dans les 7 jours suivant l'envoi. */
const WHATSAPP_WINDOW_MS = 7 * 24 * 3600_000;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function parseToken(token: string) {
  const [tenantId, secret] = token.split(".");
  if (!tenantId || !secret || !isUuid(tenantId) || secret.length < 20 || secret.length > 64) throw new SurveyError("not_found");
  return { tenantId, hash: sha256(token) };
}

/**
 * Prépare l'enquête d'un ticket résolu et renvoie le jeton du lien, ou null si la structure n'envoie pas
 * d'enquête (désactivée, offre sans CSAT) ou si le demandeur a déjà répondu.
 * Une nouvelle résolution après réouverture redonne un lien valable (l'ancien cesse de fonctionner).
 */
export async function prepareSurvey(ticket: Ticket): Promise<string | null> {
  const [tenant] = await getDb().select().from(tenants).where(eq(tenants.id, ticket.tenantId));
  if (!tenant?.csatEnabled || !features(tenant.plan).csat) return null;
  // On n'interroge pas un agent sur son propre travail.
  const [requester] = await getDb()
    .select({ role: user.role })
    .from(user)
    .where(and(eq(user.id, ticket.requesterId), eq(user.tenantId, ticket.tenantId)));
  if (!requester || isStaff(requester.role)) return null;

  const token = `${ticket.tenantId}.${randomBytes(24).toString("base64url")}`;
  const tokenHash = sha256(token);
  const done = await withTenant(ticket.tenantId, async (tx) => {
    const [existing] = await tx.select().from(satisfactionSurveys).where(eq(satisfactionSurveys.ticketId, ticket.id));
    if (existing?.answeredAt) return true;
    if (existing) {
      await tx
        .update(satisfactionSurveys)
        .set({ tokenHash, sentAt: new Date(), assigneeId: ticket.assigneeId })
        .where(eq(satisfactionSurveys.id, existing.id));
    } else {
      await tx.insert(satisfactionSurveys).values({
        tenantId: ticket.tenantId,
        ticketId: ticket.id,
        requesterId: ticket.requesterId,
        assigneeId: ticket.assigneeId,
        tokenHash,
      });
    }
    return false;
  });
  return done ? null : token;
}

function validate(rating: number, comment: string | undefined) {
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new SurveyError("invalid");
  const c = (comment ?? "").trim();
  if (c.length > 2000) throw new SurveyError("invalid");
  return c || null;
}

/** Enquête vue depuis le lien (sans connexion). */
export async function getSurveyByToken(token: string) {
  const { tenantId, hash } = parseToken(token);
  const row = await withTenant(tenantId, async (tx) => {
    const [r] = await tx
      .select({
        id: satisfactionSurveys.id,
        rating: satisfactionSurveys.rating,
        comment: satisfactionSurveys.comment,
        sentAt: satisfactionSurveys.sentAt,
        number: tickets.number,
        title: tickets.title,
      })
      .from(satisfactionSurveys)
      .innerJoin(tickets, eq(tickets.id, satisfactionSurveys.ticketId))
      .where(eq(satisfactionSurveys.tokenHash, hash));
    return r;
  });
  if (!row) throw new SurveyError("not_found");
  const [tenant] = await getDb().select({ name: tenants.name, locale: tenants.locale }).from(tenants).where(eq(tenants.id, tenantId));
  return { ...row, tenantName: tenant?.name ?? "", expired: Date.now() - row.sentAt.getTime() > ANSWER_WINDOW_MS };
}

export async function answerSurveyByToken(token: string, rating: number, comment?: string) {
  const { tenantId, hash } = parseToken(token);
  const c = validate(rating, comment);
  const ticketIdDone = await withTenant(tenantId, async (tx) => {
    const [s] = await tx.select().from(satisfactionSurveys).where(eq(satisfactionSurveys.tokenHash, hash));
    if (!s) throw new SurveyError("not_found");
    if (Date.now() - s.sentAt.getTime() > ANSWER_WINDOW_MS) throw new SurveyError("expired");
    await tx
      .update(satisfactionSurveys)
      .set({ rating, comment: c, answeredVia: "web", answeredAt: new Date() })
      .where(eq(satisfactionSurveys.id, s.id));
    return s.ticketId;
  });
  await emitEvent(tenantId, "survey.answered", { ticket_id: ticketIdDone, rating, comment: c, via: "web" });
}

/** Enquête d'un ticket pour son demandeur connecté (encart sur la page du ticket). */
export async function surveyForTicket(actor: Actor, ticketId: string) {
  if (!isUuid(ticketId)) return null;
  const [s] = await withTenant(actor.tenantId, (tx) =>
    tx
      .select()
      .from(satisfactionSurveys)
      .where(and(eq(satisfactionSurveys.ticketId, ticketId), eq(satisfactionSurveys.requesterId, actor.userId))),
  );
  if (!s) return null;
  return { rating: s.rating, comment: s.comment, open: Date.now() - s.sentAt.getTime() <= ANSWER_WINDOW_MS };
}

export async function answerSurveyForTicket(actor: Actor, ticketId: string, rating: number, comment?: string) {
  if (!isUuid(ticketId)) throw new SurveyError("not_found");
  const c = validate(rating, comment);
  const ticketIdDone = await withTenant(actor.tenantId, async (tx) => {
    const [s] = await tx
      .select()
      .from(satisfactionSurveys)
      .where(and(eq(satisfactionSurveys.ticketId, ticketId), eq(satisfactionSurveys.requesterId, actor.userId)));
    if (!s) throw new SurveyError("not_found");
    if (Date.now() - s.sentAt.getTime() > ANSWER_WINDOW_MS) throw new SurveyError("expired");
    await tx
      .update(satisfactionSurveys)
      .set({ rating, comment: c, answeredVia: "web", answeredAt: new Date() })
      .where(eq(satisfactionSurveys.id, s.id));
    return s.ticketId;
  });
  await emitEvent(actor.tenantId, "survey.answered", { ticket_id: ticketIdDone, rating, comment: c, via: "web" });
}

/**
 * Réponse par WhatsApp : « 4 » ou « 5 merci beaucoup ». Renvoie la note enregistrée, ou null si le message
 * n'est pas une note (aucune enquête récente sans réponse) : il suit alors le circuit normal (ticket).
 */
export async function answerSurveyByWhatsApp(actor: Actor, text: string): Promise<number | null> {
  const m = /^\s*([1-5])(?:\s*(?:\/\s*5|⭐+))?(?:[\s,.:!-]+([\s\S]*))?$/u.exec(text);
  if (!m) return null;
  const rating = Number(m[1]);
  const comment = m[2]?.trim() || null;
  const answered = await withTenant(actor.tenantId, async (tx) => {
    const [s] = await tx
      .select()
      .from(satisfactionSurveys)
      .where(
        and(
          eq(satisfactionSurveys.requesterId, actor.userId),
          isNull(satisfactionSurveys.answeredAt),
          gte(satisfactionSurveys.sentAt, new Date(Date.now() - WHATSAPP_WINDOW_MS)),
        ),
      )
      .orderBy(desc(satisfactionSurveys.sentAt))
      .limit(1);
    if (!s) return null;
    await tx
      .update(satisfactionSurveys)
      .set({ rating, comment: comment?.slice(0, 2000) ?? null, answeredVia: "whatsapp", answeredAt: new Date() })
      .where(eq(satisfactionSurveys.id, s.id));
    return s.ticketId;
  });
  if (!answered) return null;
  await emitEvent(actor.tenantId, "survey.answered", { ticket_id: answered, rating, comment: comment?.slice(0, 2000) ?? null, via: "whatsapp" });
  return rating;
}

/** Indicateurs de satisfaction sur une période (rapports). CSAT = part des notes 4 et 5. */
export async function satisfactionStats(actor: Actor, from: Date, to: Date) {
  if (!isStaff(actor.role)) throw new SurveyError("not_found");
  const period = and(gte(satisfactionSurveys.sentAt, from), lt(satisfactionSurveys.sentAt, to));
  const data = await withTenant(actor.tenantId, async (tx) => {
    const [totals] = await tx
      .select({
        sent: sql<number>`count(*)::int`,
        answered: sql<number>`count(${satisfactionSurveys.rating})::int`,
        average: sql<number | null>`round(avg(${satisfactionSurveys.rating}), 2)::float`,
        satisfied: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} >= 4)::int`,
        r1: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} = 1)::int`,
        r2: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} = 2)::int`,
        r3: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} = 3)::int`,
        r4: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} = 4)::int`,
        r5: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} = 5)::int`,
      })
      .from(satisfactionSurveys)
      .where(period);
    const byAgent = await tx
      .select({
        agentId: satisfactionSurveys.assigneeId,
        answered: sql<number>`count(${satisfactionSurveys.rating})::int`,
        average: sql<number | null>`round(avg(${satisfactionSurveys.rating}), 2)::float`,
        satisfied: sql<number>`count(*) filter (where ${satisfactionSurveys.rating} >= 4)::int`,
      })
      .from(satisfactionSurveys)
      .where(and(period, isNotNull(satisfactionSurveys.rating)))
      .groupBy(satisfactionSurveys.assigneeId);
    const comments = await tx
      .select({
        rating: satisfactionSurveys.rating,
        comment: satisfactionSurveys.comment,
        answeredAt: satisfactionSurveys.answeredAt,
        number: tickets.number,
        title: tickets.title,
      })
      .from(satisfactionSurveys)
      .innerJoin(tickets, eq(tickets.id, satisfactionSurveys.ticketId))
      .where(and(period, isNotNull(satisfactionSurveys.comment)))
      .orderBy(desc(satisfactionSurveys.answeredAt))
      .limit(10);
    return { totals, byAgent, comments };
  });
  const ids = data.byAgent.map((a) => a.agentId).filter(Boolean) as string[];
  const names = ids.length
    ? new Map(
        (
          await getDb()
            .select({ id: user.id, name: user.name })
            .from(user)
            .where(eq(user.tenantId, actor.tenantId))
        ).map((u) => [u.id, u.name]),
      )
    : new Map<string, string>();
  const t = data.totals;
  return {
    sent: t.sent,
    answered: t.answered,
    responseRate: t.sent ? Math.round((t.answered / t.sent) * 100) : null,
    average: t.average,
    csat: t.answered ? Math.round((t.satisfied / t.answered) * 100) : null,
    distribution: [t.r1, t.r2, t.r3, t.r4, t.r5],
    byAgent: data.byAgent
      .map((a) => ({
        name: a.agentId ? (names.get(a.agentId) ?? "—") : null,
        answered: a.answered,
        average: a.average,
        csat: a.answered ? Math.round((a.satisfied / a.answered) * 100) : null,
      }))
      .sort((a, b) => b.answered - a.answered),
    comments: data.comments,
  };
}
