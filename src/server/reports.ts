import { and, asc, count, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, withTenant } from "@/db/client";
import { categories, teams, tenants, tickets, user } from "@/db/schema";
import { fromLocal, toLocal } from "./sla/calendar";
import { isStaff, OPEN_STATUSES } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Rapports de pilotage (agents et administrateurs) : volumes, délais moyens, respect des SLA,
 * charge par agent, répartition par catégorie et par canal, export CSV.
 */

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

export class ReportError extends Error {
  constructor() {
    super("forbidden");
  }
}

const DAY = 24 * 60 * 60 * 1000;

/** Début de période : minuit (heure de la structure) il y a N-1 jours. */
function periodStart(days: Period, now: Date, tz: string) {
  const l = toLocal(new Date(now.getTime() - (days - 1) * DAY), tz);
  const fromLocalDate = `${l.y}-${String(l.m).padStart(2, "0")}-${String(l.d).padStart(2, "0")}`;
  return { from: fromLocal(l.y, l.m, l.d, 0, tz), fromLocalDate };
}

const pct = (met: number, total: number) => (total === 0 ? null : Math.round((met / total) * 1000) / 10);

export async function getReport(actor: Actor, days: Period, now = new Date()) {
  if (!isStaff(actor.role)) throw new ReportError();
  const [tenant] = await getDb().select().from(tenants).where(eq(tenants.id, actor.tenantId));
  const tz = tenant.timezone;
  const { from, fromLocalDate } = periodStart(days, now, tz);
  const fromSql = sql`${from.toISOString()}::timestamptz`;
  const bucket = days === 90 ? "week" : "day";
  const assignee = alias(user, "assignee");

  return withTenant(actor.tenantId, async (tx) => {
    const localDay = (col: typeof tickets.createdAt | typeof tickets.resolvedAt) =>
      sql<string>`to_char(date_trunc(${bucket}, ${col} at time zone ${tz}), 'YYYY-MM-DD')`;

    const [created, resolved, totals, mttr, slaResponse, slaResolution, backlog, byCategory, byChannel] =
      await Promise.all([
        tx
          .select({ bucket: localDay(tickets.createdAt), n: count() })
          .from(tickets)
          .where(gte(tickets.createdAt, from))
          .groupBy(sql`1`),
        tx
          .select({ bucket: localDay(tickets.resolvedAt), n: count() })
          .from(tickets)
          .where(and(isNotNull(tickets.resolvedAt), gte(tickets.resolvedAt, from)))
          .groupBy(sql`1`),
        tx
          .select({
            created: sql<number>`count(*) filter (where ${tickets.createdAt} >= ${fromSql})`.mapWith(Number),
            resolved: sql<number>`count(*) filter (where ${tickets.resolvedAt} >= ${fromSql})`.mapWith(Number),
            open: sql<number>`count(*) filter (where ${inArray(tickets.status, [...OPEN_STATUSES])})`.mapWith(Number),
          })
          .from(tickets),
        // Délai moyen de résolution et de première réponse, en heures calendaires, par priorité.
        tx
          .select({
            priority: tickets.priority,
            resolved: count(),
            avgResolutionHours: sql<number | null>`round((avg(extract(epoch from ${tickets.resolvedAt} - ${tickets.createdAt})) / 3600)::numeric, 1)`.mapWith(
              (v) => (v === null ? null : Number(v)),
            ),
            avgResponseHours: sql<number | null>`round((avg(extract(epoch from ${tickets.firstResponseAt} - ${tickets.createdAt})) / 3600)::numeric, 1)`.mapWith(
              (v) => (v === null ? null : Number(v)),
            ),
          })
          .from(tickets)
          .where(and(isNotNull(tickets.resolvedAt), gte(tickets.resolvedAt, from)))
          .groupBy(tickets.priority)
          .orderBy(asc(tickets.priority)),
        // Prise en charge : tickets créés sur la période, déjà répondus ou en dépassement.
        tx
          .select({
            total: count(),
            met: sql<number>`count(*) filter (where ${tickets.firstResponseAt} is not null and ${tickets.firstResponseAt} <= ${tickets.responseDueAt})`.mapWith(Number),
          })
          .from(tickets)
          .where(
            and(
              gte(tickets.createdAt, from),
              isNotNull(tickets.responseDueAt),
              sql`(${tickets.firstResponseAt} is not null or ${tickets.responseBreachedAt} is not null)`,
            ),
          ),
        // Résolution : tickets résolus sur la période et dotés d'une échéance.
        tx
          .select({
            total: count(),
            met: sql<number>`count(*) filter (where ${tickets.resolutionBreachedAt} is null and ${tickets.resolvedAt} <= ${tickets.resolutionDueAt})`.mapWith(Number),
          })
          .from(tickets)
          .where(and(isNotNull(tickets.resolvedAt), gte(tickets.resolvedAt, from), isNotNull(tickets.resolutionDueAt))),
        tx
          .select({ name: assignee.name, n: count() })
          .from(tickets)
          .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
          .where(inArray(tickets.status, [...OPEN_STATUSES]))
          .groupBy(assignee.name)
          .orderBy(sql`2 desc`),
        tx
          .select({ name: categories.name, n: count() })
          .from(tickets)
          .leftJoin(categories, eq(categories.id, tickets.categoryId))
          .where(gte(tickets.createdAt, from))
          .groupBy(categories.name)
          .orderBy(sql`2 desc`),
        tx
          .select({ channel: tickets.channel, n: count() })
          .from(tickets)
          .where(gte(tickets.createdAt, from))
          .groupBy(tickets.channel)
          .orderBy(sql`2 desc`),
      ]);

    // Série complète (jours ou semaines sans ticket compris).
    const buckets: string[] = [];
    const start = new Date(`${fromLocalDate}T00:00:00Z`);
    if (bucket === "week") {
      const monday = new Date(start.getTime() - (((start.getUTCDay() || 7) - 1) * DAY));
      for (let d = monday; d.getTime() <= now.getTime() + DAY; d = new Date(d.getTime() + 7 * DAY)) {
        buckets.push(d.toISOString().slice(0, 10));
      }
    } else {
      for (let i = 0; i < days; i++) buckets.push(new Date(start.getTime() + i * DAY).toISOString().slice(0, 10));
    }
    const c = new Map(created.map((r) => [r.bucket, r.n]));
    const r = new Map(resolved.map((x) => [x.bucket, x.n]));

    return {
      days,
      bucket,
      series: buckets.map((b) => ({ bucket: b, created: c.get(b) ?? 0, resolved: r.get(b) ?? 0 })),
      totals: totals[0],
      mttr,
      sla: {
        response: { ...slaResponse[0], rate: pct(slaResponse[0].met, slaResponse[0].total) },
        resolution: { ...slaResolution[0], rate: pct(slaResolution[0].met, slaResolution[0].total) },
      },
      backlog,
      byCategory,
      byChannel,
    };
  });
}

// ─── Export CSV ────────────────────────────────────────────────────────────

/** Cellule CSV (séparateur « ; » pour Excel en français) ; neutralise les formules (=, +, -, @). */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = v instanceof Date ? v.toISOString().replace("T", " ").slice(0, 16) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function exportTicketsCsv(actor: Actor, days: Period, now = new Date()) {
  if (!isStaff(actor.role)) throw new ReportError();
  const from = new Date(now.getTime() - days * DAY);
  const requester = alias(user, "requester");
  const assignee = alias(user, "assignee");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx
      .select({
        t: tickets,
        category: categories.name,
        team: teams.name,
        requester: requester.name,
        assignee: assignee.name,
      })
      .from(tickets)
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .leftJoin(teams, eq(teams.id, tickets.teamId))
      .leftJoin(requester, eq(requester.id, tickets.requesterId))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .where(gte(tickets.createdAt, from))
      .orderBy(asc(tickets.number)),
  );

  const header = [
    "numero",
    "type",
    "titre",
    "statut",
    "priorite",
    "categorie",
    "equipe",
    "demandeur",
    "agent",
    "canal",
    "cree_le",
    "premiere_reponse",
    "resolu_le",
    "sla_prise_en_charge",
    "sla_resolution",
  ];
  const slaState = (due: Date | null, done: Date | null, breached: Date | null) =>
    !due ? "" : breached || (done && done > due) ? "depasse" : done ? "respecte" : "en_cours";
  const lines = rows.map(({ t, ...x }) =>
    [
      t.number,
      t.type,
      t.title,
      t.status,
      `P${t.priority}`,
      x.category,
      x.team,
      x.requester,
      x.assignee,
      t.channel,
      t.createdAt,
      t.firstResponseAt,
      t.resolvedAt,
      slaState(t.responseDueAt, t.firstResponseAt, t.responseBreachedAt),
      slaState(t.resolutionDueAt, t.resolvedAt, t.resolutionBreachedAt),
    ]
      .map(csvCell)
      .join(";"),
  );
  // BOM UTF-8 : Excel affiche correctement les accents.
  return "﻿" + [header.join(";"), ...lines].join("\r\n") + "\r\n";
}
