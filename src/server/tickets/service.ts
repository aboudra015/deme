import { and, asc, desc, eq, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb, withTenant, type Tx } from "@/db/client";
import { applyRoutingRules } from "../automation";
import { emitEvent, ticketPayload } from "../webhooks";
import {
  categories,
  LEVELS,
  teams,
  TICKET_STATUSES,
  TICKET_TYPES,
  ticketAttachments,
  ticketComments,
  ticketCounters,
  ticketEvents,
  tickets,
  user,
  type Level,
  type Role,
  type TicketChannel,
  type ChangeType,
  type RiskLevel,
  CHANGE_TYPES,
  RISK_LEVELS,
  ticketApprovals,
  type TicketEventType,
  type TicketStatus,
  type TicketType,
} from "@/db/schema";
import {
  canTransition,
  computePriority,
  isAllowedMimeType,
  isStaff,
  MAX_ATTACHMENT_BYTES,
  OPEN_STATUSES,
} from "./rules";
import {
  notifyApprovalRequested,
  notifyApprovalDecided,
  notifyAssigned,
  notifyComment,
  notifyResolved,
  notifyTicketCreated,
} from "../notifications";
import { breachedCondition, dueDates, loadSlaConfig, slaChanges } from "../sla/service";

// ─── Types ─────────────────────────────────────────────────────────────────

/** Qui agit : toujours dérivé de la session côté serveur (requireUser), jamais du client. */
export type Actor = { userId: string; tenantId: string; role: Role };

export type FileInput = { filename: string; mimeType: string; content: Buffer };

export type TicketErrorCode =
  | "not_found"
  | "forbidden"
  | "invalid"
  | "invalid_transition"
  | "file_too_large"
  | "file_type";

export class TicketError extends Error {
  constructor(public code: TicketErrorCode, message?: string) {
    super(message ?? code);
    this.name = "TicketError";
  }
}

export type CreateTicketInput = {
  type: TicketType;
  title: string;
  description?: string;
  categoryId?: string | null;
  urgency?: Level;
  /** Réservé aux agents : un demandeur crée toujours avec un impact moyen. */
  impact?: Level;
  teamId?: string | null;
  assigneeId?: string | null;
  /** Réservé aux agents : ticket créé pour le compte d'un demandeur (téléphone, visite). */
  requesterId?: string | null;
  attachments?: FileInput[];
  /** Fixé par le code serveur (ex. « email » pour la réception d'emails) ; jamais lu depuis un formulaire. */
  channel?: TicketChannel;
  /**
   * Clé unique de l'envoi (générée par le navigateur) : un formulaire rejoué après une coupure réseau
   * ou un double clic renvoie le ticket déjà créé au lieu d'en créer un second.
   */
  submissionKey?: string;
};

/** Violation d'unicité PostgreSQL (Drizzle l'enveloppe dans `cause`). */
function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: unknown } | null;
  return !!e && typeof e === "object" && (e.code === "23505" || (e.cause !== undefined && isUniqueViolation(e.cause)));
}

const SUBMISSION_KEY = /^[A-Za-z0-9-]{8,64}$/;

/** Ticket déjà créé par cet envoi (clé aléatoire, unique dans la structure), s'il existe. */
async function findSubmitted(actor: Actor, key: string) {
  const [t] = await withTenant(actor.tenantId, (tx) =>
    tx
      .select()
      .from(tickets)
      .where(eq(tickets.submissionKey, key)),
  );
  return t;
}

export type UpdateTicketInput = {
  status?: TicketStatus;
  assigneeId?: string | null;
  teamId?: string | null;
  categoryId?: string | null;
  impact?: Level;
  urgency?: Level;
};

export type TicketScope = "open" | "mine" | "unassigned" | "breached" | "all";

// ─── Validation ────────────────────────────────────────────────────────────

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function assertLevel(v: unknown): asserts v is Level {
  if (!(LEVELS as readonly unknown[]).includes(v)) throw new TicketError("invalid", "niveau invalide");
}

function checkFile(f: FileInput) {
  if (f.content.byteLength > MAX_ATTACHMENT_BYTES) throw new TicketError("file_too_large");
  if (!isAllowedMimeType(f.mimeType)) throw new TicketError("file_type");
  if (!f.filename.trim()) throw new TicketError("invalid", "nom de fichier vide");
}

/** Un membre du personnel (admin ou agent) de la structure. La table user est globale : filtre explicite. */
async function assertStaffMember(tenantId: string, userId: string) {
  const [u] = await getDb()
    .select({ role: user.role })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.tenantId, tenantId)));
  if (!u || !isStaff(u.role)) throw new TicketError("invalid", "agent inconnu");
}

async function assertMember(tenantId: string, userId: string) {
  const [u] = await getDb()
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.tenantId, tenantId)));
  if (!u) throw new TicketError("invalid", "utilisateur inconnu");
}

/**
 * Les clés étrangères ne passent pas par la RLS : on vérifie, dans le contexte du tenant,
 * que l'équipe et la catégorie lui appartiennent bien.
 */
async function assertTeam(tx: Tx, teamId: string) {
  if (!isUuid(teamId)) throw new TicketError("invalid", "équipe invalide");
  const [t] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, teamId));
  if (!t) throw new TicketError("invalid", "équipe inconnue");
}

async function assertCategory(tx: Tx, categoryId: string) {
  if (!isUuid(categoryId)) throw new TicketError("invalid", "catégorie invalide");
  const [c] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
  if (!c) throw new TicketError("invalid", "catégorie inconnue");
}

// ─── Écritures internes ────────────────────────────────────────────────────

async function nextTicketNumber(tx: Tx, tenantId: string): Promise<number> {
  const [row] = await tx
    .insert(ticketCounters)
    .values({ tenantId, lastNumber: 1 })
    .onConflictDoUpdate({
      target: ticketCounters.tenantId,
      set: { lastNumber: sql`${ticketCounters.lastNumber} + 1` },
    })
    .returning({ n: ticketCounters.lastNumber });
  return row.n;
}

async function logEvent(
  tx: Tx,
  actor: Actor,
  ticketId: string,
  type: TicketEventType,
  fromValue: string | null = null,
  toValue: string | null = null,
  isInternal = false,
) {
  await tx.insert(ticketEvents).values({
    tenantId: actor.tenantId,
    ticketId,
    actorId: actor.userId,
    type,
    fromValue,
    toValue,
    isInternal,
  });
}

async function storeAttachments(
  tx: Tx,
  actor: Actor,
  ticketId: string,
  files: FileInput[],
  commentId: string | null,
  isInternal: boolean,
) {
  for (const f of files) {
    await tx.insert(ticketAttachments).values({
      tenantId: actor.tenantId,
      ticketId,
      commentId,
      uploadedBy: actor.userId,
      filename: f.filename.slice(0, 200),
      mimeType: f.mimeType,
      size: f.content.byteLength,
      isInternal,
      content: f.content,
    });
    await logEvent(tx, actor, ticketId, "attachment_added", null, f.filename.slice(0, 200), isInternal);
  }
}

/** Charge un ticket visible par l'acteur (un demandeur ne voit que les siens). */
async function loadVisibleTicket(tx: Tx, actor: Actor, where: SQL) {
  const [t] = await tx.select().from(tickets).where(where);
  if (!t) throw new TicketError("not_found");
  if (!isStaff(actor.role) && t.requesterId !== actor.userId) {
    // Un approbateur (ex. responsable hiérarchique) voit le ticket qu'il doit approuver.
    const [a] = await tx
      .select({ id: ticketApprovals.id })
      .from(ticketApprovals)
      .where(and(eq(ticketApprovals.ticketId, t.id), eq(ticketApprovals.approverId, actor.userId)));
    if (!a) throw new TicketError("not_found");
  }
  return t;
}

/** Champs fixés par le code serveur (catalogue, CAB), jamais lus depuis un formulaire. */
export type TrustedTicketFields = {
  teamId?: string | null;
  approverIds?: string[];
  serviceItemId?: string | null;
  formData?: Record<string, string | number | boolean> | null;
};

export type ChangeInput = {
  changeType: ChangeType;
  risk: RiskLevel;
  plannedStart: Date;
  plannedEnd: Date;
  implementationPlan?: string;
  rollbackPlan?: string;
};

async function adminIds(tenantId: string) {
  const rows = await getDb()
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.tenantId, tenantId), eq(user.role, "admin")));
  return rows.map((r) => r.id);
}

// ─── API publique ──────────────────────────────────────────────────────────

export async function createTicket(
  actor: Actor,
  input: CreateTicketInput & { change?: ChangeInput },
  trusted: TrustedTicketFields = {},
) {
  const staff = isStaff(actor.role);
  // Problèmes et changements : réservés aux agents.
  if ((input.type === "problem" || input.type === "change") && !staff) throw new TicketError("forbidden");
  const title = input.title?.trim() ?? "";
  const description = input.description?.trim() ?? "";
  if (!(TICKET_TYPES as readonly string[]).includes(input.type)) throw new TicketError("invalid", "type invalide");
  if (title.length < 3 || title.length > 200) throw new TicketError("invalid", "titre invalide");
  if (description.length > 20_000) throw new TicketError("invalid", "description trop longue");

  const chosenUrgency = input.urgency ?? 2;
  const chosenImpact = staff ? (input.impact ?? 2) : 2;
  assertLevel(chosenUrgency);
  assertLevel(chosenImpact);

  const files = input.attachments ?? [];
  files.forEach(checkFile);

  const requesterId = staff && input.requesterId ? input.requesterId : actor.userId;
  if (requesterId !== actor.userId) await assertMember(actor.tenantId, requesterId);
  const chosenAssigneeId = staff ? (input.assigneeId ?? null) : null;
  if (chosenAssigneeId) await assertStaffMember(actor.tenantId, chosenAssigneeId);

  // Changement : fenêtre planifiée obligatoire ; approbation du CAB (administrateurs) sauf changement standard.
  let change: ChangeInput | null = null;
  let approverIds = [...new Set(trusted.approverIds ?? [])];
  if (input.type === "change") {
    change = input.change ?? null;
    if (
      !change ||
      !(CHANGE_TYPES as readonly string[]).includes(change.changeType) ||
      !(RISK_LEVELS as readonly string[]).includes(change.risk) ||
      !(change.plannedStart instanceof Date) ||
      !(change.plannedEnd instanceof Date) ||
      Number.isNaN(change.plannedStart.getTime()) ||
      Number.isNaN(change.plannedEnd.getTime()) ||
      change.plannedEnd <= change.plannedStart
    ) {
      throw new TicketError("invalid", "changement invalide");
    }
    if (change.changeType !== "standard" && approverIds.length === 0) approverIds = await adminIds(actor.tenantId);
  }
  for (const id of approverIds) await assertMember(actor.tenantId, id);
  const needsApproval = approverIds.length > 0;

  const submissionKey = input.submissionKey && SUBMISSION_KEY.test(input.submissionKey) ? input.submissionKey : null;
  if (submissionKey) {
    const already = await findSubmitted(actor, submissionKey);
    if (already) return already;
  }

  let created: typeof tickets.$inferSelect;
  try {
    created = await insertTicket();
  } catch (err) {
    // Deux envois simultanés de la même clé : le second retrouve le ticket du premier.
    const again = submissionKey && isUniqueViolation(err) ? await findSubmitted(actor, submissionKey) : undefined;
    if (again) return again;
    throw err;
  }
  async function insertTicket() {
    return withTenant(actor.tenantId, async (tx) => {
    const chosenTeamId = trusted.teamId !== undefined ? trusted.teamId : staff ? (input.teamId ?? null) : null;
    if (chosenTeamId) await assertTeam(tx, chosenTeamId);
    const categoryId = input.categoryId ?? null;
    if (categoryId) await assertCategory(tx, categoryId);

    // Règles de routage : elles complètent ce que la personne n'a pas choisi, sans jamais le remplacer.
    const channel = input.channel ?? (staff ? "agent" : "portal");
    const routed = await applyRoutingRules(tx, actor.tenantId, { type: input.type, categoryId, channel, title, description });
    const teamId = chosenTeamId ?? routed?.teamId ?? null;
    const assigneeId = chosenAssigneeId ?? routed?.assigneeId ?? null;
    const impact = staff && input.impact !== undefined ? chosenImpact : (routed?.impact ?? chosenImpact);
    const urgency = staff && input.urgency !== undefined ? chosenUrgency : (routed?.urgency ?? chosenUrgency);

    const number = await nextTicketNumber(tx, actor.tenantId);
    const now = new Date();
    const priority = computePriority(impact, urgency);
    const due = dueDates(now, priority, 0, await loadSlaConfig(tx, actor.tenantId));
    const [ticket] = await tx
      .insert(tickets)
      .values({
        createdAt: now,
        updatedAt: now,
        responseDueAt: due.responseDueAt,
        resolutionDueAt: due.resolutionDueAt,
        tenantId: actor.tenantId,
        number,
        type: input.type,
        title,
        description,
        status: needsApproval ? "awaiting_approval" : assigneeId ? "assigned" : "new",
        // En attente d'approbation : le chrono SLA ne court pas.
        slaPausedAt: needsApproval ? now : null,
        serviceItemId: trusted.serviceItemId ?? null,
        formData: trusted.formData ?? null,
        changeType: change?.changeType ?? null,
        risk: change?.risk ?? null,
        plannedStart: change?.plannedStart ?? null,
        plannedEnd: change?.plannedEnd ?? null,
        implementationPlan: change?.implementationPlan?.trim().slice(0, 20_000) || null,
        rollbackPlan: change?.rollbackPlan?.trim().slice(0, 20_000) || null,
        impact,
        urgency,
        priority,
        channel,
        submissionKey,
        requesterId,
        assigneeId,
        teamId,
        categoryId,
      })
      .returning();

    await logEvent(tx, actor, ticket.id, "created", null, ticket.status);
    if (routed) await logEvent(tx, actor, ticket.id, "rule_applied", null, routed.ruleName);
    await storeAttachments(tx, actor, ticket.id, files, null, false);
    if (needsApproval) {
      await tx
        .insert(ticketApprovals)
        .values(approverIds.map((approverId) => ({ tenantId: actor.tenantId, ticketId: ticket.id, approverId })));
      await logEvent(tx, actor, ticket.id, "approval_requested", null, String(approverIds.length));
    }
    return ticket;
  });
  }
  await notifyTicketCreated(created);
  await emitEvent(created.tenantId, "ticket.created", { ticket: ticketPayload(created) });
  if (needsApproval) for (const id of approverIds) await notifyApprovalRequested(created, id);
  return created;
}

export async function listTickets(
  actor: Actor,
  filters: { scope?: TicketScope; type?: TicketType; search?: string } = {},
) {
  const requester = alias(user, "requester");
  const assignee = alias(user, "assignee");
  const staff = isStaff(actor.role);
  const scope = filters.scope ?? "open";

  const conditions: SQL[] = [];
  if (!staff) conditions.push(eq(tickets.requesterId, actor.userId));
  if (scope === "open" || scope === "unassigned" || scope === "mine") {
    conditions.push(inArray(tickets.status, [...OPEN_STATUSES]));
  }
  if (scope === "mine" && staff) conditions.push(eq(tickets.assigneeId, actor.userId));
  if (scope === "unassigned") conditions.push(isNull(tickets.assigneeId));
  if (scope === "breached") conditions.push(breachedCondition()!);
  if (filters.type && (TICKET_TYPES as readonly string[]).includes(filters.type)) {
    conditions.push(eq(tickets.type, filters.type));
  }
  const search = filters.search?.trim();
  if (search) {
    const asNumber = Number(search.replace(/^#/, ""));
    const text = ilike(tickets.title, `%${search.replace(/[%_\\]/g, "\\$&")}%`);
    conditions.push(Number.isInteger(asNumber) && asNumber > 0 ? or(text, eq(tickets.number, asNumber))! : text);
  }

  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({
        id: tickets.id,
        number: tickets.number,
        type: tickets.type,
        title: tickets.title,
        status: tickets.status,
        priority: tickets.priority,
        createdAt: tickets.createdAt,
        updatedAt: tickets.updatedAt,
        firstResponseAt: tickets.firstResponseAt,
        responseDueAt: tickets.responseDueAt,
        resolutionDueAt: tickets.resolutionDueAt,
        slaPausedAt: tickets.slaPausedAt,
        responseBreachedAt: tickets.responseBreachedAt,
        resolutionBreachedAt: tickets.resolutionBreachedAt,
        requesterName: requester.name,
        assigneeName: assignee.name,
        teamName: teams.name,
        categoryName: categories.name,
      })
      .from(tickets)
      .innerJoin(requester, eq(requester.id, tickets.requesterId))
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .leftJoin(teams, eq(teams.id, tickets.teamId))
      .leftJoin(categories, eq(categories.id, tickets.categoryId))
      .where(conditions.length ? and(...conditions) : undefined)
      .orderBy(asc(tickets.priority), desc(tickets.updatedAt))
      .limit(200),
  );
}

export type TimelineItem =
  | {
      kind: "comment";
      id: string;
      at: Date;
      authorName: string | null;
      body: string;
      isInternal: boolean;
      attachments: { id: string; filename: string; mimeType: string; size: number }[];
    }
  | {
      kind: "event";
      id: string;
      at: Date;
      actorName: string | null;
      type: TicketEventType;
      fromValue: string | null;
      toValue: string | null;
      /** Pour une affectation, une équipe ou une catégorie : noms lisibles des valeurs. */
      fromLabel: string | null;
      toLabel: string | null;
    };

/** Fiche complète d'un ticket : champs, noms liés, pièces jointes et historique (filtré pour un demandeur). */
export async function getTicket(actor: Actor, number: number) {
  if (!Number.isInteger(number) || number < 1) throw new TicketError("not_found");
  const staff = isStaff(actor.role);

  return withTenant(actor.tenantId, async (tx) => {
    const t = await loadVisibleTicket(tx, actor, eq(tickets.number, number));
    const names = new Map<string, string>();
    const ids = [t.requesterId, t.assigneeId].filter(Boolean) as string[];

    const [comments, events, attachments, team, category] = await Promise.all([
      tx
        .select()
        .from(ticketComments)
        .where(
          and(eq(ticketComments.ticketId, t.id), staff ? undefined : eq(ticketComments.isInternal, false)),
        )
        .orderBy(asc(ticketComments.createdAt)),
      tx
        .select()
        .from(ticketEvents)
        .where(and(eq(ticketEvents.ticketId, t.id), staff ? undefined : eq(ticketEvents.isInternal, false)))
        .orderBy(asc(ticketEvents.createdAt)),
      tx
        .select({
          id: ticketAttachments.id,
          filename: ticketAttachments.filename,
          mimeType: ticketAttachments.mimeType,
          size: ticketAttachments.size,
          commentId: ticketAttachments.commentId,
        })
        .from(ticketAttachments)
        .where(
          and(
            eq(ticketAttachments.ticketId, t.id),
            staff ? undefined : eq(ticketAttachments.isInternal, false),
          ),
        )
        .orderBy(asc(ticketAttachments.createdAt)),
      t.teamId ? tx.select({ name: teams.name }).from(teams).where(eq(teams.id, t.teamId)) : [],
      t.categoryId
        ? tx.select({ name: categories.name }).from(categories).where(eq(categories.id, t.categoryId))
        : [],
    ]);

    for (const c of comments) if (c.authorId) ids.push(c.authorId);
    for (const e of events) {
      if (e.actorId) ids.push(e.actorId);
      if (e.type === "assignee_changed") {
        if (e.fromValue) ids.push(e.fromValue);
        if (e.toValue) ids.push(e.toValue);
      }
    }
    const needsRefs = events.some((e) => e.type === "team_changed" || e.type === "category_changed");
    const refNames = new Map<string, string>();
    if (needsRefs) {
      for (const r of await tx.select({ id: teams.id, name: teams.name }).from(teams)) refNames.set(r.id, r.name);
      for (const r of await tx.select({ id: categories.id, name: categories.name }).from(categories)) {
        refNames.set(r.id, r.name);
      }
    }
    if (ids.length) {
      const people = await tx
        .select({ id: user.id, name: user.name })
        .from(user)
        .where(and(inArray(user.id, [...new Set(ids)]), eq(user.tenantId, actor.tenantId)));
      for (const p of people) names.set(p.id, p.name);
    }

    const labelFor = (type: TicketEventType, v: string | null) => {
      if (!v) return null;
      if (type === "assignee_changed") return names.get(v) ?? null;
      if (type === "team_changed" || type === "category_changed") return refNames.get(v) ?? null;
      return null;
    };

    const timeline: TimelineItem[] = [
      ...comments.map((c) => ({
        kind: "comment" as const,
        id: c.id,
        at: c.createdAt,
        authorName: c.authorId ? (names.get(c.authorId) ?? null) : null,
        body: c.body,
        isInternal: c.isInternal,
        attachments: attachments.filter((a) => a.commentId === c.id),
      })),
      ...events
        // Les commentaires et pièces jointes sont déjà montrés en tant que tels.
        .filter((e) => e.type !== "commented" && e.type !== "attachment_added")
        .map((e) => ({
          kind: "event" as const,
          id: e.id,
          at: e.createdAt,
          actorName: e.actorId ? (names.get(e.actorId) ?? null) : null,
          type: e.type,
          fromValue: e.fromValue,
          toValue: e.toValue,
          fromLabel: labelFor(e.type, e.fromValue),
          toLabel: labelFor(e.type, e.toValue),
        })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime());

    const [approvals, linkedIncidents, problem] = await Promise.all([
      tx
        .select({
          approverId: ticketApprovals.approverId,
          name: user.name,
          status: ticketApprovals.status,
          comment: ticketApprovals.comment,
          decidedAt: ticketApprovals.decidedAt,
        })
        .from(ticketApprovals)
        .innerJoin(user, eq(user.id, ticketApprovals.approverId))
        .where(eq(ticketApprovals.ticketId, t.id)),
      t.type === "problem"
        ? tx
            .select({ id: tickets.id, number: tickets.number, title: tickets.title, status: tickets.status })
            .from(tickets)
            .where(eq(tickets.problemId, t.id))
            .orderBy(asc(tickets.number))
        : Promise.resolve([]),
      t.problemId && staff
        ? tx.select({ id: tickets.id, number: tickets.number, title: tickets.title }).from(tickets).where(eq(tickets.id, t.problemId))
        : Promise.resolve([]),
    ]);

    return {
      ticket: t,
      approvals,
      linkedIncidents,
      problem: problem[0] ?? null,
      requesterName: names.get(t.requesterId) ?? null,
      assigneeName: t.assigneeId ? (names.get(t.assigneeId) ?? null) : null,
      teamName: team[0]?.name ?? null,
      categoryName: category[0]?.name ?? null,
      /** Pièces jointes déposées à la création (hors commentaires). */
      attachments: attachments.filter((a) => !a.commentId),
      timeline,
    };
  });
}

/** Modification par un agent : statut, affectation, équipe, catégorie, impact, urgence. Chaque changement est journalisé. */
export async function updateTicket(actor: Actor, ticketId: string, patch: UpdateTicketInput) {
  if (!isStaff(actor.role)) throw new TicketError("forbidden");
  if (!isUuid(ticketId)) throw new TicketError("not_found");
  if (patch.status !== undefined && !(TICKET_STATUSES as readonly string[]).includes(patch.status)) {
    throw new TicketError("invalid", "statut invalide");
  }
  if (patch.impact !== undefined) assertLevel(patch.impact);
  if (patch.urgency !== undefined) assertLevel(patch.urgency);
  if (patch.assigneeId) await assertStaffMember(actor.tenantId, patch.assigneeId);

  const { before, after } = await withTenant(actor.tenantId, async (tx) => {
    const t = await loadVisibleTicket(tx, actor, eq(tickets.id, ticketId));
    if (t.status === "closed" || t.status === "cancelled") {
      // Un ticket clos ou annulé est figé (traçabilité).
      if (Object.values(patch).some((v) => v !== undefined)) throw new TicketError("invalid_transition");
    }

    const changes: Partial<typeof tickets.$inferInsert> = {};
    let status = t.status;

    if (patch.assigneeId !== undefined && patch.assigneeId !== t.assigneeId) {
      changes.assigneeId = patch.assigneeId;
      await logEvent(tx, actor, t.id, "assignee_changed", t.assigneeId, patch.assigneeId);
      // Affecter un ticket nouveau le passe automatiquement à « affecté ».
      // (Le formulaire renvoie toujours le statut courant : un statut inchangé ne bloque pas ce passage.)
      if (patch.assigneeId && t.status === "new" && (patch.status === undefined || patch.status === "new")) {
        status = "assigned";
      }
    }
    if (patch.teamId !== undefined && patch.teamId !== t.teamId) {
      if (patch.teamId) await assertTeam(tx, patch.teamId);
      changes.teamId = patch.teamId;
      await logEvent(tx, actor, t.id, "team_changed", t.teamId, patch.teamId);
    }
    if (patch.categoryId !== undefined && patch.categoryId !== t.categoryId) {
      if (patch.categoryId) await assertCategory(tx, patch.categoryId);
      changes.categoryId = patch.categoryId;
      await logEvent(tx, actor, t.id, "category_changed", t.categoryId, patch.categoryId);
    }

    const impact = patch.impact ?? t.impact;
    const urgency = patch.urgency ?? t.urgency;
    if (impact !== t.impact || urgency !== t.urgency) {
      const priority = computePriority(impact, urgency);
      Object.assign(changes, { impact, urgency, priority });
      if (priority !== t.priority) {
        await logEvent(tx, actor, t.id, "priority_changed", String(t.priority), String(priority));
      }
    }

    if (patch.status !== undefined && patch.status !== t.status) {
      if (!canTransition(t.status, patch.status)) throw new TicketError("invalid_transition");
      status = patch.status;
    }
    // Retirer l'agent d'un ticket « affecté » le ramène à « nouveau ».
    if (status === "assigned" && changes.assigneeId === null && (patch.status ?? t.status) === t.status) {
      status = "new";
    }
    if (status !== t.status) {
      changes.status = status;
      await logEvent(tx, actor, t.id, "status_changed", t.status, status);
      if (status === "resolved") changes.resolvedAt = new Date();
      if (status === "closed") changes.closedAt = new Date();
      if (t.status === "resolved" && status === "in_progress") changes.resolvedAt = null;
    }

    // SLA : pause / reprise du chrono, nouvelle échéance si la priorité change, première réponse.
    const finalPriority = changes.priority ?? t.priority;
    Object.assign(
      changes,
      slaChanges(t, { status, priority: finalPriority }, await loadSlaConfig(tx, actor.tenantId), {
        firstResponse: status !== t.status && (status === "in_progress" || status === "resolved"),
      }),
    );

    if (Object.keys(changes).length === 0) return { before: t, after: t };
    const [updated] = await tx.update(tickets).set(changes).where(eq(tickets.id, t.id)).returning();
    return { before: t, after: updated };
  });

  if (after.assigneeId && after.assigneeId !== before.assigneeId) await notifyAssigned(after, actor.userId);
  if (after !== before) {
    // Champs modifiés, avec l'ancienne valeur : l'intégration sait ce qui a changé sans tout comparer.
    const changes: Record<string, { from: unknown; to: unknown }> = {};
    for (const k of ["status", "assigneeId", "teamId", "categoryId", "impact", "urgency", "priority"] as const) {
      if (before[k] !== after[k]) changes[k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)] = { from: before[k], to: after[k] };
    }
    if (Object.keys(changes).length) await emitEvent(after.tenantId, "ticket.updated", { ticket: ticketPayload(after), changes });
    if (after.status === "resolved" && before.status !== "resolved") {
      await emitEvent(after.tenantId, "ticket.resolved", { ticket: ticketPayload(after) });
    }
  }
  if (after.status === "resolved" && before.status !== "resolved") {
    await notifyResolved(after);
    if (after.type === "problem") await resolveLinkedIncidents(actor, after);
  }
  return after;
}

/**
 * Commentaire public (visible du demandeur) ou note interne (agents uniquement).
 * Quand le demandeur répond à un ticket « en attente » ou « résolu », il repasse « en cours ».
 */
export async function addComment(
  actor: Actor,
  ticketId: string,
  input: { body: string; isInternal?: boolean; attachments?: FileInput[] },
) {
  if (!isUuid(ticketId)) throw new TicketError("not_found");
  const staff = isStaff(actor.role);
  const body = input.body?.trim() ?? "";
  const files = input.attachments ?? [];
  if (!body && files.length === 0) throw new TicketError("invalid", "commentaire vide");
  if (body.length > 20_000) throw new TicketError("invalid", "commentaire trop long");
  files.forEach(checkFile);
  const isInternal = staff ? Boolean(input.isInternal) : false;

  const { ticket, comment } = await withTenant(actor.tenantId, async (tx) => {
    const t = await loadVisibleTicket(tx, actor, eq(tickets.id, ticketId));
    if (t.status === "closed" || t.status === "cancelled") throw new TicketError("invalid_transition");

    const [comment] = await tx
      .insert(ticketComments)
      .values({ tenantId: actor.tenantId, ticketId: t.id, authorId: actor.userId, body, isInternal })
      .returning();
    await logEvent(tx, actor, t.id, "commented", null, null, isInternal);
    await storeAttachments(tx, actor, t.id, files, comment.id, isInternal);

    const changes: Partial<typeof tickets.$inferInsert> = { updatedAt: new Date() };
    // Le demandeur répond : un ticket « en attente » repart, un ticket « résolu » est rouvert.
    if (!staff && (t.status === "pending" || t.status === "resolved")) {
      changes.status = "in_progress";
      if (t.status === "resolved") changes.resolvedAt = null;
      await logEvent(tx, actor, t.id, "status_changed", t.status, "in_progress");
    }
    Object.assign(
      changes,
      slaChanges(t, { status: changes.status ?? t.status, priority: t.priority }, await loadSlaConfig(tx, actor.tenantId), {
        firstResponse: staff && !isInternal,
      }),
    );
    const [ticket] = await tx.update(tickets).set(changes).where(eq(tickets.id, t.id)).returning();
    return { ticket, comment };
  });

  await notifyComment(ticket, actor.userId, comment.body, comment.isInternal);
  await emitEvent(ticket.tenantId, "ticket.commented", {
    ticket: ticketPayload(ticket),
    comment: { id: comment.id, author_id: comment.authorId, body: comment.body, internal: comment.isInternal, created_at: comment.createdAt },
  });
  return comment;
}

/** Téléchargement d'une pièce jointe, avec les mêmes règles de visibilité que le ticket. */
export async function getAttachment(actor: Actor, attachmentId: string) {
  if (!isUuid(attachmentId)) throw new TicketError("not_found");
  return withTenant(actor.tenantId, async (tx) => {
    const [a] = await tx.select().from(ticketAttachments).where(eq(ticketAttachments.id, attachmentId));
    if (!a) throw new TicketError("not_found");
    await loadVisibleTicket(tx, actor, eq(tickets.id, a.ticketId));
    if (a.isInternal && !isStaff(actor.role)) throw new TicketError("not_found");
    return a;
  });
}

// ─── Listes de référence pour les formulaires ──────────────────────────────

export async function listStaff(tenantId: string) {
  return getDb()
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(and(eq(user.tenantId, tenantId), inArray(user.role, ["admin", "agent"])))
    .orderBy(asc(user.name));
}

/** Tous les membres de la structure (pour créer un ticket au nom d'un demandeur). */
export async function listMembers(tenantId: string) {
  return getDb()
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(eq(user.tenantId, tenantId))
    .orderBy(asc(user.name));
}

export async function listTeamsAndCategories(tenantId: string) {
  return withTenant(tenantId, async (tx) => ({
    teams: await tx.select({ id: teams.id, name: teams.name }).from(teams).orderBy(asc(teams.name)),
    categories: await tx
      .select({ id: categories.id, name: categories.name, parentId: categories.parentId })
      .from(categories)
      .orderBy(asc(categories.name)),
  }));
}

/** Compteurs pour le tableau de bord. */
export async function ticketStats(actor: Actor) {
  const staff = isStaff(actor.role);
  return withTenant(actor.tenantId, async (tx) => {
    const base = staff ? undefined : eq(tickets.requesterId, actor.userId);
    const [row] = await tx
      .select({
        open: sql<number>`count(*) filter (where ${inArray(tickets.status, [...OPEN_STATUSES])})`.mapWith(Number),
        unassigned: sql<number>`count(*) filter (where ${inArray(tickets.status, [...OPEN_STATUSES])} and ${tickets.assigneeId} is null)`.mapWith(Number),
        mine: sql<number>`count(*) filter (where ${inArray(tickets.status, [...OPEN_STATUSES])} and ${tickets.assigneeId} = ${actor.userId})`.mapWith(Number),
        critical: sql<number>`count(*) filter (where ${inArray(tickets.status, [...OPEN_STATUSES])} and ${tickets.priority} = 1)`.mapWith(Number),
        breached: sql<number>`count(*) filter (where ${breachedCondition()})`.mapWith(Number),
      })
      .from(tickets)
      .where(base);
    return row;
  });
}

// ─── Approbations (catalogue, CAB) ─────────────────────────────────────────

/**
 * Décision d'un approbateur. Un refus annule le ticket ; quand TOUS ont approuvé,
 * le ticket entre dans le circuit normal (« nouveau » ou « affecté ») et le chrono SLA démarre.
 */
export async function decideApproval(
  actor: Actor,
  ticketId: string,
  decision: "approved" | "rejected",
  comment = "",
) {
  if (!isUuid(ticketId)) throw new TicketError("not_found");
  if (decision !== "approved" && decision !== "rejected") throw new TicketError("invalid");
  const note = comment.trim().slice(0, 2000);
  if (decision === "rejected" && note.length < 3) throw new TicketError("invalid", "motif requis");

  const result = await withTenant(actor.tenantId, async (tx) => {
    const [approval] = await tx
      .select()
      .from(ticketApprovals)
      .where(and(eq(ticketApprovals.ticketId, ticketId), eq(ticketApprovals.approverId, actor.userId)));
    if (!approval) throw new TicketError("not_found");
    const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
    if (approval.status !== "pending" || t.status !== "awaiting_approval") throw new TicketError("invalid_transition");

    await tx
      .update(ticketApprovals)
      .set({ status: decision, comment: note || null, decidedAt: new Date() })
      .where(eq(ticketApprovals.id, approval.id));
    await logEvent(tx, actor, t.id, decision, null, note || null);

    let status: TicketStatus | null = null;
    if (decision === "rejected") status = "cancelled";
    else {
      const rest = await tx
        .select({ id: ticketApprovals.id })
        .from(ticketApprovals)
        .where(and(eq(ticketApprovals.ticketId, t.id), inArray(ticketApprovals.status, ["pending", "rejected"])));
      if (rest.length === 0) status = t.assigneeId ? "assigned" : "new";
    }
    if (!status) return { ticket: t, final: null };

    await logEvent(tx, actor, t.id, "status_changed", t.status, status);
    const changes: Partial<typeof tickets.$inferInsert> = {
      status,
      ...slaChanges(t, { status, priority: t.priority }, await loadSlaConfig(tx, actor.tenantId)),
    };
    // Le délai de résolution part de l'approbation, pas de la demande.
    if (status !== "cancelled") {
      const due = dueDates(new Date(), t.priority, 0, await loadSlaConfig(tx, actor.tenantId));
      Object.assign(changes, {
        responseDueAt: due.responseDueAt,
        resolutionDueAt: due.resolutionDueAt,
        slaPausedMinutes: 0,
        slaPausedAt: null,
      });
    }
    const [updated] = await tx.update(tickets).set(changes).where(eq(tickets.id, t.id)).returning();
    return { ticket: updated, final: status };
  });

  if (result.final === "cancelled") await notifyApprovalDecided(result.ticket, "rejected", actor.userId, note);
  else if (result.final) await notifyApprovalDecided(result.ticket, "approved", actor.userId, note);
  return result.ticket;
}

/** Tickets que l'acteur doit approuver. */
export async function myPendingApprovals(actor: Actor) {
  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({ id: tickets.id, number: tickets.number, title: tickets.title, type: tickets.type, createdAt: tickets.createdAt })
      .from(ticketApprovals)
      .innerJoin(tickets, eq(tickets.id, ticketApprovals.ticketId))
      .where(
        and(
          eq(ticketApprovals.approverId, actor.userId),
          eq(ticketApprovals.status, "pending"),
          eq(tickets.status, "awaiting_approval"),
        ),
      )
      .orderBy(asc(tickets.createdAt)),
  );
}

// ─── Problèmes ─────────────────────────────────────────────────────────────

/** Rattache un incident à un problème (ou le détache avec `null`). */
export async function linkToProblem(actor: Actor, incidentId: string, problemId: string | null) {
  if (!isStaff(actor.role)) throw new TicketError("forbidden");
  if (!isUuid(incidentId) || (problemId !== null && !isUuid(problemId))) throw new TicketError("not_found");
  return withTenant(actor.tenantId, async (tx) => {
    const [incident] = await tx.select().from(tickets).where(eq(tickets.id, incidentId));
    if (!incident || incident.type !== "incident") throw new TicketError("invalid", "incident attendu");
    let problemNumber: string | null = null;
    if (problemId) {
      const [problem] = await tx.select().from(tickets).where(eq(tickets.id, problemId));
      if (!problem || problem.type !== "problem") throw new TicketError("invalid", "problème attendu");
      if (problem.status === "closed" || problem.status === "cancelled") throw new TicketError("invalid_transition");
      problemNumber = String(problem.number);
    }
    await tx.update(tickets).set({ problemId }).where(eq(tickets.id, incident.id));
    await logEvent(tx, actor, incident.id, "problem_linked", null, problemNumber);
  });
}

/** Problèmes encore ouverts, pour le rattachement d'un incident. */
export async function openProblems(actor: Actor) {
  if (!isStaff(actor.role)) return [];
  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({ id: tickets.id, number: tickets.number, title: tickets.title })
      .from(tickets)
      .where(and(eq(tickets.type, "problem"), inArray(tickets.status, [...OPEN_STATUSES])))
      .orderBy(desc(tickets.number)),
  );
}

/** Champs propres aux problèmes (cause, contournement) et aux changements (plans). */
export async function updateItilDetails(
  actor: Actor,
  ticketId: string,
  fields: { rootCause?: string; workaround?: string; implementationPlan?: string; rollbackPlan?: string },
) {
  if (!isStaff(actor.role)) throw new TicketError("forbidden");
  if (!isUuid(ticketId)) throw new TicketError("not_found");
  const clean = (v?: string) => (v === undefined ? undefined : v.trim().slice(0, 20_000) || null);
  return withTenant(actor.tenantId, async (tx) => {
    const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
    if (!t) throw new TicketError("not_found");
    if (t.status === "closed" || t.status === "cancelled") throw new TicketError("invalid_transition");
    const set =
      t.type === "problem"
        ? { rootCause: clean(fields.rootCause), workaround: clean(fields.workaround) }
        : t.type === "change"
          ? { implementationPlan: clean(fields.implementationPlan), rollbackPlan: clean(fields.rollbackPlan) }
          : null;
    if (!set) throw new TicketError("invalid");
    const [updated] = await tx.update(tickets).set(set).where(eq(tickets.id, t.id)).returning();
    return updated;
  });
}

/**
 * Problème résolu → ses incidents encore actifs sont résolus à leur tour,
 * avec un commentaire public qui donne la solution au demandeur.
 */
async function resolveLinkedIncidents(actor: Actor, problem: typeof tickets.$inferSelect) {
  const linked = await withTenant(actor.tenantId, (tx) =>
    tx
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.problemId, problem.id),
          inArray(tickets.status, ["new", "assigned", "in_progress", "pending"]),
        ),
      ),
  );
  const solution = problem.workaround || problem.rootCause || "";
  for (const incident of linked) {
    await addComment(actor, incident.id, {
      body: `Résolu par le problème #${problem.number}.${solution ? `\n\n${solution}` : ""}`,
    });
    await withTenant(actor.tenantId, (tx) => logEvent(tx, actor, incident.id, "resolved_by_problem", null, String(problem.number)));
    await updateTicket(actor, incident.id, { status: "resolved" });
  }
  return linked.length;
}

// ─── Calendrier des changements ────────────────────────────────────────────

/** Changements planifiés sur une période, avec les chevauchements (conflits) signalés. */
export async function changeCalendar(actor: Actor, from: Date, to: Date) {
  if (!isStaff(actor.role)) throw new TicketError("forbidden");
  const assignee = alias(user, "assignee");
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx
      .select({
        id: tickets.id,
        number: tickets.number,
        title: tickets.title,
        status: tickets.status,
        changeType: tickets.changeType,
        risk: tickets.risk,
        plannedStart: tickets.plannedStart,
        plannedEnd: tickets.plannedEnd,
        assigneeName: assignee.name,
      })
      .from(tickets)
      .leftJoin(assignee, eq(assignee.id, tickets.assigneeId))
      .where(
        and(
          eq(tickets.type, "change"),
          sql`${tickets.status} <> 'cancelled'`,
          sql`${tickets.plannedEnd} >= ${from.toISOString()}::timestamptz`,
          sql`${tickets.plannedStart} <= ${to.toISOString()}::timestamptz`,
        ),
      )
      .orderBy(asc(tickets.plannedStart)),
  );
  return rows.map((r) => ({
    ...r,
    conflictsWith: rows
      .filter((o) => o.id !== r.id && o.plannedStart! < r.plannedEnd! && r.plannedStart! < o.plannedEnd!)
      .map((o) => o.number),
  }));
}
