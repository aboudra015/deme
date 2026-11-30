import { and, asc, desc, eq, gte, inArray, ne, or } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import {
  INCIDENT_STATES,
  SERVICE_STATUSES,
  statusIncidents,
  statusIncidentUpdates,
  statusServices,
  tenants,
  tickets,
  type IncidentState,
  type ServiceStatus,
} from "@/db/schema";
import { features } from "./billing/plans";
import { isStaff } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Page d'état des services : les agents annoncent les incidents et maintenances, les utilisateurs voient
 * l'état de chaque service sans ouvrir de ticket (moins d'appels « est-ce que la messagerie marche ? »).
 * L'état d'un service découle de ses incidents en cours ; il n'est jamais saisi à la main.
 */

export class StatusError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found") {
    super(code);
    this.name = "StatusError";
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const RECENT_DAYS = 14;

function requireStaff(actor: Actor) {
  if (!isStaff(actor.role)) throw new StatusError("forbidden");
}

/** Le plus grave des effets (ordre de SERVICE_STATUSES). */
export function worst(statuses: ServiceStatus[]): ServiceStatus {
  return statuses.reduce<ServiceStatus>(
    (acc, s) => (SERVICE_STATUSES.indexOf(s) > SERVICE_STATUSES.indexOf(acc) ? s : acc),
    "operational",
  );
}

// ─── Gestion (agents) ──────────────────────────────────────────────────────

export async function saveService(actor: Actor, id: string | null, input: { name: string; description?: string; position?: number }) {
  requireStaff(actor);
  const name = input.name?.trim() ?? "";
  if (name.length < 2 || name.length > 80 || (input.description ?? "").length > 300) throw new StatusError("invalid");
  if (id !== null && !isUuid(id)) throw new StatusError("not_found");
  const values = { name, description: (input.description ?? "").trim(), position: Math.max(0, Math.min(999, input.position ?? 0)) };
  return withTenant(actor.tenantId, async (tx) => {
    if (id) {
      const [r] = await tx
        .update(statusServices)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(statusServices.id, id))
        .returning({ id: statusServices.id });
      if (!r) throw new StatusError("not_found");
      return r;
    }
    const [r] = await tx
      .insert(statusServices)
      .values({ ...values, tenantId: actor.tenantId })
      .returning({ id: statusServices.id });
    return r;
  });
}

export async function deleteService(actor: Actor, id: string) {
  if (actor.role !== "admin") throw new StatusError("forbidden");
  if (!isUuid(id)) throw new StatusError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(statusServices).where(eq(statusServices.id, id)));
}

export async function createIncident(
  actor: Actor,
  input: { title: string; effect: ServiceStatus; serviceIds: string[]; message: string; state?: IncidentState; ticketNumber?: number | null },
) {
  requireStaff(actor);
  const title = input.title?.trim() ?? "";
  const message = input.message?.trim() ?? "";
  const state = input.state ?? "investigating";
  if (title.length < 3 || title.length > 160 || message.length < 3 || message.length > 5000) throw new StatusError("invalid");
  if (!SERVICE_STATUSES.includes(input.effect) || input.effect === "operational") throw new StatusError("invalid");
  if (!INCIDENT_STATES.includes(state) || state === "resolved") throw new StatusError("invalid");
  const serviceIds = [...new Set(input.serviceIds)].filter(isUuid);
  if (serviceIds.length === 0) throw new StatusError("invalid");
  return withTenant(actor.tenantId, async (tx) => {
    const found = await tx.select({ id: statusServices.id }).from(statusServices).where(inArray(statusServices.id, serviceIds));
    if (found.length !== serviceIds.length) throw new StatusError("invalid");
    let ticketId: string | null = null;
    if (input.ticketNumber) {
      const [t] = await tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.number, input.ticketNumber));
      if (!t) throw new StatusError("invalid");
      ticketId = t.id;
    }
    const [incident] = await tx
      .insert(statusIncidents)
      .values({ tenantId: actor.tenantId, title, effect: input.effect, state, serviceIds, ticketId, createdById: actor.userId })
      .returning();
    await tx.insert(statusIncidentUpdates).values({ tenantId: actor.tenantId, incidentId: incident.id, state, message, authorId: actor.userId });
    return incident;
  });
}

/** Point d'étape (« identifié », « sous surveillance », « résolu ») avec un message pour les utilisateurs. */
export async function addIncidentUpdate(actor: Actor, incidentId: string, input: { state: IncidentState; message: string }) {
  requireStaff(actor);
  if (!isUuid(incidentId)) throw new StatusError("not_found");
  const message = input.message?.trim() ?? "";
  if (!INCIDENT_STATES.includes(input.state) || message.length < 3 || message.length > 5000) throw new StatusError("invalid");
  await withTenant(actor.tenantId, async (tx) => {
    const [i] = await tx.select().from(statusIncidents).where(eq(statusIncidents.id, incidentId));
    if (!i) throw new StatusError("not_found");
    if (i.state === "resolved") throw new StatusError("invalid");
    const now = new Date();
    await tx
      .update(statusIncidents)
      .set({ state: input.state, updatedAt: now, resolvedAt: input.state === "resolved" ? now : null })
      .where(eq(statusIncidents.id, incidentId));
    await tx.insert(statusIncidentUpdates).values({ tenantId: actor.tenantId, incidentId, state: input.state, message, authorId: actor.userId });
  });
}

// ─── Lecture ───────────────────────────────────────────────────────────────

async function readStatus(tenantId: string, opts: { withTickets: boolean }) {
  return withTenant(tenantId, async (tx) => {
    const services = await tx.select().from(statusServices).orderBy(asc(statusServices.position), asc(statusServices.name));
    const since = new Date(Date.now() - RECENT_DAYS * 24 * 3600_000);
    const incidents = await tx
      .select()
      .from(statusIncidents)
      .where(or(ne(statusIncidents.state, "resolved"), gte(statusIncidents.resolvedAt, since)))
      .orderBy(desc(statusIncidents.createdAt))
      .limit(50);
    const updates = incidents.length
      ? await tx
          .select({
            incidentId: statusIncidentUpdates.incidentId,
            state: statusIncidentUpdates.state,
            message: statusIncidentUpdates.message,
            createdAt: statusIncidentUpdates.createdAt,
          })
          .from(statusIncidentUpdates)
          .where(inArray(statusIncidentUpdates.incidentId, incidents.map((i) => i.id)))
          .orderBy(desc(statusIncidentUpdates.createdAt))
      : [];
    const ticketNumbers =
      opts.withTickets && incidents.some((i) => i.ticketId)
        ? new Map(
            (
              await tx
                .select({ id: tickets.id, number: tickets.number })
                .from(tickets)
                .where(inArray(tickets.id, incidents.map((i) => i.ticketId).filter(Boolean) as string[]))
            ).map((t) => [t.id, t.number]),
          )
        : new Map<string, number>();

    const active = incidents.filter((i) => i.state !== "resolved");
    const shaped = (list: typeof incidents) =>
      list.map((i) => ({
        id: i.id,
        title: i.title,
        effect: i.effect,
        state: i.state,
        createdAt: i.createdAt,
        resolvedAt: i.resolvedAt,
        services: services.filter((s) => i.serviceIds.includes(s.id)).map((s) => s.name),
        updates: updates.filter((u) => u.incidentId === i.id).map(({ state, message, createdAt }) => ({ state, message, createdAt })),
        // Lien vers le ticket interne : réservé aux agents, jamais sur la page publique.
        ...(opts.withTickets && i.ticketId ? { ticketNumber: ticketNumbers.get(i.ticketId) ?? null } : {}),
      }));
    const svc = services.map((s) => ({
      id: s.id,
      name: s.name,
      description: s.description,
      position: s.position,
      status: worst(active.filter((i) => i.serviceIds.includes(s.id)).map((i) => i.effect)),
    }));
    return {
      overall: worst(svc.map((s) => s.status)),
      services: svc,
      active: shaped(active),
      recent: shaped(incidents.filter((i) => i.state === "resolved")),
    };
  });
}

/** Vue des membres connectés (tous rôles) : la page d'état interne et le bandeau du tableau de bord. */
export async function statusForMembers(actor: Actor) {
  return readStatus(actor.tenantId, { withTickets: isStaff(actor.role) });
}

/** Page publique /status/<slug> : seulement si la structure l'a rendue publique et que son offre l'inclut. */
export async function publicStatus(slug: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return null;
  const [tenant] = await getDb().select().from(tenants).where(eq(tenants.slug, slug));
  if (!tenant || !tenant.statusPagePublic || !features(tenant.plan).statusPage) return null;
  return { tenant: { name: tenant.name, locale: tenant.locale, timezone: tenant.timezone }, ...(await readStatus(tenant.id, { withTickets: false })) };
}

/** Réglages d'administration : enquêtes de satisfaction et page publique. */
export async function saveVisibilitySettings(actor: Actor, input: { csatEnabled: boolean; statusPagePublic: boolean }) {
  if (actor.role !== "admin") throw new StatusError("forbidden");
  await getDb()
    .update(tenants)
    .set({ csatEnabled: input.csatEnabled, statusPagePublic: input.statusPagePublic, updatedAt: new Date() })
    .where(and(eq(tenants.id, actor.tenantId)));
}
