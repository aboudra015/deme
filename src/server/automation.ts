import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { getDb, withTenant, type Tx } from "@/db/client";
import {
  ASSIGN_MODES,
  automationRules,
  cannedResponses,
  categories,
  LEVELS,
  teamMembers,
  teams,
  TICKET_CHANNELS,
  TICKET_STATUSES,
  TICKET_TYPES,
  tenants,
  tickets,
  user,
  type AssignMode,
  type Level,
  type RuleConditions,
  type TicketStatus,
} from "@/db/schema";
import { features } from "./billing/plans";
import { isStaff, OPEN_STATUSES } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Automatisations : règles de routage appliquées à la création d'un ticket (équipe, agent, priorité)
 * et réponses types des agents. Réservé aux offres qui incluent `automation`.
 */

export class AutomationError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found") {
    super(code);
    this.name = "AutomationError";
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Minuscules, sans accents ni ponctuation superflue : « Réseau » et « reseau » se valent. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9@.\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

export type TicketDraft = { type: string; categoryId: string | null; channel: string; title: string; description: string };

/**
 * Une règle s'applique si toutes ses conditions renseignées sont vraies. Un mot-clé est cherché comme mot
 * entier (« vpn » ne correspond pas à « vpnclient ») ; il suffit qu'un des mots-clés soit présent.
 */
export function matchRule(c: RuleConditions, d: TicketDraft): boolean {
  if (c.types.length && !c.types.includes(d.type)) return false;
  if (c.categoryIds.length && (!d.categoryId || !c.categoryIds.includes(d.categoryId))) return false;
  if (c.channels.length && !c.channels.includes(d.channel)) return false;
  if (c.keywords.length) {
    const text = ` ${normalize(`${d.title} ${d.description}`)} `;
    if (!c.keywords.some((k) => text.includes(` ${normalize(k)} `))) return false;
  }
  return true;
}

export type RoutingResult = { ruleId: string; ruleName: string; teamId: string | null; assigneeId: string | null; impact: Level | null; urgency: Level | null };

/** Agent de l'équipe (ou de la structure) ayant le moins de tickets ouverts ; à égalité, ordre alphabétique. */
async function leastLoaded(tx: Tx, tenantId: string, teamId: string | null): Promise<string | null> {
  const staff = (await getDb().select({ id: user.id, name: user.name, role: user.role }).from(user).where(eq(user.tenantId, tenantId))).filter(
    (u) => isStaff(u.role),
  );
  let candidates = staff;
  if (teamId) {
    const memberIds = new Set(
      (await tx.select({ userId: teamMembers.userId }).from(teamMembers).where(eq(teamMembers.teamId, teamId))).map((m) => m.userId),
    );
    const inTeam = staff.filter((u) => memberIds.has(u.id));
    // Équipe sans agent : on répartit entre tous les agents plutôt que de laisser le ticket sans personne.
    if (inTeam.length) candidates = inTeam;
  }
  if (!candidates.length) return null;
  const loads = await tx
    .select({ assigneeId: tickets.assigneeId, n: count() })
    .from(tickets)
    .where(and(inArray(tickets.assigneeId, candidates.map((c) => c.id)), inArray(tickets.status, [...OPEN_STATUSES])))
    .groupBy(tickets.assigneeId);
  const load = new Map(loads.map((l) => [l.assigneeId, l.n]));
  candidates.sort((a, b) => (load.get(a.id) ?? 0) - (load.get(b.id) ?? 0) || a.name.localeCompare(b.name));
  return candidates[0].id;
}

/** Première règle active qui correspond au ticket (appelée dans la transaction de création). */
export async function applyRoutingRules(tx: Tx, tenantId: string, draft: TicketDraft): Promise<RoutingResult | null> {
  const [tenant] = await getDb().select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant || !features(tenant.plan).automation) return null;
  const rules = await tx
    .select()
    .from(automationRules)
    .where(eq(automationRules.active, true))
    .orderBy(asc(automationRules.position), asc(automationRules.createdAt));
  const rule = rules.find((r) => matchRule(r.conditions, draft));
  if (!rule) return null;
  let assigneeId: string | null = null;
  if (rule.assignMode === "user" && rule.setAssigneeId) {
    // L'agent a pu perdre son rôle depuis la création de la règle.
    const [u] = await getDb()
      .select({ role: user.role })
      .from(user)
      .where(and(eq(user.id, rule.setAssigneeId), eq(user.tenantId, tenantId)));
    assigneeId = u && isStaff(u.role) ? rule.setAssigneeId : null;
  } else if (rule.assignMode === "least_loaded") {
    assigneeId = await leastLoaded(tx, tenantId, rule.setTeamId);
  }
  await tx
    .update(automationRules)
    .set({ hits: sql`${automationRules.hits} + 1` })
    .where(eq(automationRules.id, rule.id));
  return {
    ruleId: rule.id,
    ruleName: rule.name,
    teamId: rule.setTeamId,
    assigneeId,
    impact: (rule.setImpact as Level | null) ?? null,
    urgency: (rule.setUrgency as Level | null) ?? null,
  };
}

// ─── Gestion des règles (administrateurs) ──────────────────────────────────

async function requireAutomation(actor: Actor, adminOnly: boolean) {
  if (adminOnly ? actor.role !== "admin" : !isStaff(actor.role)) throw new AutomationError("forbidden");
  const [t] = await getDb().select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, actor.tenantId));
  if (!t || !features(t.plan).automation) throw new AutomationError("forbidden");
}

export type RuleInput = {
  name: string;
  position?: number;
  active: boolean;
  conditions: RuleConditions;
  setTeamId?: string | null;
  assignMode: AssignMode;
  setAssigneeId?: string | null;
  setImpact?: number | null;
  setUrgency?: number | null;
};

/** Mots-clés saisis séparés par des virgules ou des retours à la ligne. */
export function parseKeywords(text: string): string[] {
  return [...new Set(text.split(/[,\n]/).map((k) => k.trim()).filter((k) => normalize(k).length >= 2))].slice(0, 30);
}

export async function listRules(actor: Actor) {
  await requireAutomation(actor, true);
  return withTenant(actor.tenantId, (tx) =>
    tx.select().from(automationRules).orderBy(asc(automationRules.position), asc(automationRules.createdAt)),
  );
}

export async function saveRule(actor: Actor, id: string | null, input: RuleInput) {
  await requireAutomation(actor, true);
  if (id !== null && !isUuid(id)) throw new AutomationError("not_found");
  const name = input.name?.trim() ?? "";
  const c = input.conditions;
  const level = (v: number | null | undefined) => (v === null || v === undefined ? null : (LEVELS as readonly number[]).includes(v) ? v : NaN);
  const setImpact = level(input.setImpact);
  const setUrgency = level(input.setUrgency);
  if (
    name.length < 2 ||
    name.length > 80 ||
    !ASSIGN_MODES.includes(input.assignMode) ||
    Number.isNaN(setImpact) ||
    Number.isNaN(setUrgency) ||
    c.types.some((x) => !(TICKET_TYPES as readonly string[]).includes(x)) ||
    c.channels.some((x) => !(TICKET_CHANNELS as readonly string[]).includes(x)) ||
    c.categoryIds.some((x) => !isUuid(x))
  ) {
    throw new AutomationError("invalid");
  }
  const conditions: RuleConditions = { types: [...new Set(c.types)], categoryIds: [...new Set(c.categoryIds)], channels: [...new Set(c.channels)], keywords: c.keywords.slice(0, 30) };
  // Une règle sans condition s'appliquerait à tout : on exige au moins un critère.
  if (!conditions.types.length && !conditions.categoryIds.length && !conditions.channels.length && !conditions.keywords.length) {
    throw new AutomationError("invalid");
  }
  const teamId = input.setTeamId || null;
  const assigneeId = input.assignMode === "user" ? input.setAssigneeId || null : null;
  if (input.assignMode === "user" && !assigneeId) throw new AutomationError("invalid");
  if (!teamId && !assigneeId && input.assignMode !== "least_loaded" && setImpact === null && setUrgency === null) {
    throw new AutomationError("invalid"); // règle sans effet
  }
  if (assigneeId) {
    const [u] = await getDb()
      .select({ role: user.role })
      .from(user)
      .where(and(eq(user.id, assigneeId), eq(user.tenantId, actor.tenantId)));
    if (!u || !isStaff(u.role)) throw new AutomationError("invalid");
  }
  const values = {
    name,
    position: Math.max(0, Math.min(999, Math.trunc(input.position ?? 0))),
    active: input.active,
    conditions,
    setTeamId: teamId,
    assignMode: input.assignMode,
    setAssigneeId: assigneeId,
    setImpact,
    setUrgency,
  };
  return withTenant(actor.tenantId, async (tx) => {
    if (teamId && !(await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId))).length) throw new AutomationError("invalid");
    if (conditions.categoryIds.length) {
      const found = await tx.select({ id: categories.id }).from(categories).where(inArray(categories.id, conditions.categoryIds));
      if (found.length !== conditions.categoryIds.length) throw new AutomationError("invalid");
    }
    if (id) {
      const [r] = await tx
        .update(automationRules)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(automationRules.id, id))
        .returning({ id: automationRules.id });
      if (!r) throw new AutomationError("not_found");
      return r;
    }
    const [r] = await tx
      .insert(automationRules)
      .values({ ...values, tenantId: actor.tenantId })
      .returning({ id: automationRules.id });
    return r;
  });
}

export async function deleteRule(actor: Actor, id: string) {
  await requireAutomation(actor, true);
  if (!isUuid(id)) throw new AutomationError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(automationRules).where(eq(automationRules.id, id)));
}

// ─── Réponses types (agents) ───────────────────────────────────────────────

export async function listCannedResponses(actor: Actor) {
  await requireAutomation(actor, false);
  return withTenant(actor.tenantId, (tx) => tx.select().from(cannedResponses).orderBy(asc(cannedResponses.title)));
}

export async function saveCannedResponse(actor: Actor, id: string | null, input: { title: string; body: string; setStatus?: string | null }) {
  await requireAutomation(actor, false);
  if (id !== null && !isUuid(id)) throw new AutomationError("not_found");
  const title = input.title?.trim() ?? "";
  const body = input.body?.trim() ?? "";
  const setStatus = input.setStatus || null;
  if (title.length < 2 || title.length > 80 || body.length < 2 || body.length > 5000) throw new AutomationError("invalid");
  if (setStatus && !(TICKET_STATUSES as readonly string[]).includes(setStatus)) throw new AutomationError("invalid");
  const values = { title, body, setStatus: setStatus as TicketStatus | null };
  return withTenant(actor.tenantId, async (tx) => {
    if (id) {
      const [r] = await tx
        .update(cannedResponses)
        .set({ ...values, updatedAt: new Date() })
        .where(eq(cannedResponses.id, id))
        .returning({ id: cannedResponses.id });
      if (!r) throw new AutomationError("not_found");
      return r;
    }
    const [r] = await tx
      .insert(cannedResponses)
      .values({ ...values, tenantId: actor.tenantId })
      .returning({ id: cannedResponses.id });
    return r;
  });
}

export async function deleteCannedResponse(actor: Actor, id: string) {
  await requireAutomation(actor, false);
  if (!isUuid(id)) throw new AutomationError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(cannedResponses).where(eq(cannedResponses.id, id)));
}

/** Remplace les variables d'une réponse type. Les variables inconnues sont laissées telles quelles. */
export function fillTemplate(body: string, vars: { requester: string; number: number; title: string; agent: string }) {
  const map: Record<string, string> = {
    demandeur: vars.requester,
    requester: vars.requester,
    numero: `#${vars.number}`,
    number: `#${vars.number}`,
    titre: vars.title,
    title: vars.title,
    agent: vars.agent,
  };
  return body.replace(/\{(\w+)\}/g, (m, k: string) => map[normalize(k)] ?? m);
}

/** Compte une utilisation (classement des réponses les plus utiles). */
export async function countCannedUse(actor: Actor, id: string) {
  if (!isUuid(id) || !isStaff(actor.role)) return;
  await withTenant(actor.tenantId, (tx) =>
    tx
      .update(cannedResponses)
      .set({ uses: sql`${cannedResponses.uses} + 1` })
      .where(eq(cannedResponses.id, id)),
  );
}
