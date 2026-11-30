import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import { getDb, withTenant, type Tx } from "@/db/client";
import {
  slaPolicies,
  slaSettings,
  ticketEvents,
  tickets,
  tenants,
  type Priority,
  type TicketStatus,
} from "@/db/schema";
import { features } from "../billing/plans";
import { notifySla } from "../notifications";
import { addBusinessMinutes, businessMinutesBetween, DEFAULT_CALENDAR, type BusinessCalendar } from "./calendar";

/**
 * Accords de niveau de service (SLA) : échéances de première réponse et de résolution par priorité,
 * comptées en heures ouvrées. Le chrono de résolution s'arrête quand le ticket est « en attente »
 * (on attend le demandeur) ou « résolu », et repart à la reprise.
 */

export type Policy = { priority: Priority; responseMinutes: number; resolutionMinutes: number; businessHours: boolean };
export type SlaConfig = { calendar: BusinessCalendar; policies: Record<Priority, Policy> };

/** Objectifs par défaut (heures ouvrées) — modifiables par chaque structure. */
export const DEFAULT_POLICIES: Record<Priority, Policy> = {
  1: { priority: 1, responseMinutes: 30, resolutionMinutes: 4 * 60, businessHours: true },
  2: { priority: 2, responseMinutes: 60, resolutionMinutes: 8 * 60, businessHours: true },
  3: { priority: 3, responseMinutes: 4 * 60, resolutionMinutes: 24 * 60, businessHours: true },
  4: { priority: 4, responseMinutes: 8 * 60, resolutionMinutes: 45 * 60, businessHours: true },
};

/** Statuts où le chrono de résolution est arrêté. */
export const PAUSED_STATUSES: readonly TicketStatus[] = ["awaiting_approval", "pending", "resolved"];
/** Statuts où les échéances sont surveillées. */
export const ACTIVE_STATUSES: readonly TicketStatus[] = ["new", "assigned", "in_progress"];

export const WARNING_RATIO = 0.75;

export async function loadSlaConfig(tx: Tx, tenantId: string): Promise<SlaConfig> {
  const [[settings], rows, [tenant]] = await Promise.all([
    tx.select().from(slaSettings).where(eq(slaSettings.tenantId, tenantId)),
    tx.select().from(slaPolicies).where(eq(slaPolicies.tenantId, tenantId)),
    getDb().select({ timeZone: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)),
  ]);
  const calendar: BusinessCalendar = settings
    ? {
        timeZone: tenant?.timeZone ?? DEFAULT_CALENDAR.timeZone,
        workdays: settings.workdays,
        startMinute: settings.startMinute,
        endMinute: settings.endMinute,
        maliHolidays: settings.maliHolidays,
        extraHolidays: settings.extraHolidays,
      }
    : { ...DEFAULT_CALENDAR, timeZone: tenant?.timeZone ?? DEFAULT_CALENDAR.timeZone };
  const policies = { ...DEFAULT_POLICIES };
  for (const r of rows) policies[r.priority] = r;
  return { calendar, policies };
}

const calFor = (config: SlaConfig, p: Policy) => (p.businessHours ? config.calendar : null);

/** Échéances d'un ticket à partir de sa création, de sa priorité et du temps passé en pause. */
export function dueDates(createdAt: Date, priority: Priority, pausedMinutes: number, config: SlaConfig) {
  const p = config.policies[priority];
  const cal = calFor(config, p);
  return {
    responseDueAt: addBusinessMinutes(createdAt, p.responseMinutes, cal),
    resolutionDueAt: addBusinessMinutes(createdAt, p.resolutionMinutes + pausedMinutes, cal),
  };
}

type TicketRow = typeof tickets.$inferSelect;

/**
 * Champs SLA à mettre à jour quand un ticket change (statut, priorité, première réponse).
 * Appelée par le service des tickets dans sa transaction.
 */
export function slaChanges(
  before: TicketRow,
  after: { status: TicketStatus; priority: Priority },
  config: SlaConfig,
  opts: { now?: Date; firstResponse?: boolean } = {},
): Partial<TicketRow> {
  const now = opts.now ?? new Date();
  const changes: Partial<TicketRow> = {};
  let pausedMinutes = before.slaPausedMinutes;
  const wasPaused = PAUSED_STATUSES.includes(before.status);
  const isPaused = PAUSED_STATUSES.includes(after.status);
  const cal = calFor(config, config.policies[after.priority]);

  if (!wasPaused && isPaused) changes.slaPausedAt = now;
  if (wasPaused && !isPaused) {
    if (before.slaPausedAt) pausedMinutes += Math.round(businessMinutesBetween(before.slaPausedAt, now, cal));
    changes.slaPausedAt = null;
    changes.slaPausedMinutes = pausedMinutes;
  }

  if (opts.firstResponse && !before.firstResponseAt) changes.firstResponseAt = now;

  const resumed = wasPaused && !isPaused;
  if (resumed || after.priority !== before.priority) {
    const due = dueDates(before.createdAt, after.priority, pausedMinutes, config);
    changes.resolutionDueAt = due.resolutionDueAt;
    if (after.priority !== before.priority && !before.firstResponseAt) changes.responseDueAt = due.responseDueAt;
  }
  return changes;
}

// ─── Surveillance périodique ───────────────────────────────────────────────

export type SlaAlert = {
  tenantId: string;
  ticket: TicketRow;
  kind: "response" | "resolution";
  level: "warning" | "breached";
};

/** Instant où 75 % du délai est consommé. */
function warningAt(ticket: TicketRow, kind: "response" | "resolution", config: SlaConfig) {
  const p = config.policies[ticket.priority];
  const target = kind === "response" ? p.responseMinutes : p.resolutionMinutes;
  const paused = kind === "response" ? 0 : ticket.slaPausedMinutes;
  return addBusinessMinutes(ticket.createdAt, Math.round(target * WARNING_RATIO) + paused, calFor(config, p));
}

/** Examine les tickets actifs d'une structure et marque alertes et dépassements (une seule fois chacun). */
export async function checkTenantSla(tenantId: string, now = new Date()): Promise<SlaAlert[]> {
  return withTenant(tenantId, async (tx) => {
    const config = await loadSlaConfig(tx, tenantId);
    const candidates = await tx
      .select()
      .from(tickets)
      .where(
        and(
          inArray(tickets.status, [...ACTIVE_STATUSES]),
          or(isNull(tickets.resolutionBreachedAt), and(isNull(tickets.firstResponseAt), isNull(tickets.responseBreachedAt))),
        ),
      );

    const alerts: SlaAlert[] = [];
    for (const t of candidates) {
      const changes: Partial<TicketRow> = {};
      const raise = async (kind: SlaAlert["kind"], level: SlaAlert["level"]) => {
        alerts.push({ tenantId, ticket: t, kind, level });
        await tx.insert(ticketEvents).values({
          tenantId,
          ticketId: t.id,
          actorId: null,
          type: level === "warning" ? "sla_warning" : "sla_breached",
          toValue: kind,
          isInternal: true,
        });
      };

      if (!t.firstResponseAt && t.responseDueAt && !t.responseBreachedAt) {
        if (now >= t.responseDueAt) {
          changes.responseBreachedAt = now;
          changes.responseWarnedAt = t.responseWarnedAt ?? now;
          await raise("response", "breached");
        } else if (!t.responseWarnedAt && now >= warningAt(t, "response", config)) {
          changes.responseWarnedAt = now;
          await raise("response", "warning");
        }
      }
      if (t.resolutionDueAt && !t.resolutionBreachedAt) {
        if (now >= t.resolutionDueAt) {
          changes.resolutionBreachedAt = now;
          changes.resolutionWarnedAt = t.resolutionWarnedAt ?? now;
          await raise("resolution", "breached");
        } else if (!t.resolutionWarnedAt && now >= warningAt(t, "resolution", config)) {
          changes.resolutionWarnedAt = now;
          await raise("resolution", "warning");
        }
      }
      if (Object.keys(changes).length) {
        // Pas de mise à jour de updatedAt : une alerte n'est pas une activité sur le ticket.
        await tx.update(tickets).set({ ...changes, updatedAt: t.updatedAt }).where(eq(tickets.id, t.id));
      }
    }
    return alerts;
  });
}

/** Vérifie toutes les structures (tâche planifiée toutes les 5 minutes). */
export async function checkAllSla(now = new Date()) {
  const all = await getDb().select({ id: tenants.id, plan: tenants.plan }).from(tenants);
  const alerts: SlaAlert[] = [];
  // Les alertes SLA font partie des offres Essai, Essentiel, Pro et Souverain (pas Gratuit).
  for (const t of all) if (features(t.plan).sla) alerts.push(...(await checkTenantSla(t.id, now)));
  return alerts;
}

/** Tickets actifs dont une échéance est dépassée (tableau de bord, liste). */
export function breachedCondition() {
  return and(
    inArray(tickets.status, [...ACTIVE_STATUSES]),
    or(and(isNull(tickets.firstResponseAt), isNotNull(tickets.responseBreachedAt)), isNotNull(tickets.resolutionBreachedAt)),
  );
}

/** Tâche planifiée complète : vérifie, puis envoie les alertes (après validation des transactions). */
export async function runSlaCheck(now = new Date()) {
  const alerts = await checkAllSla(now);
  for (const a of alerts) await notifySla(a);
  return {
    warnings: alerts.filter((a) => a.level === "warning").length,
    breaches: alerts.filter((a) => a.level === "breached").length,
  };
}
