import { and, asc, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import {
  LEVELS,
  TICKET_STATUSES,
  TICKET_TYPES,
  ticketComments,
  tickets,
  user,
  type Level,
  type TicketStatus,
  type TicketType,
} from "@/db/schema";
import { AssetError, listAssets } from "../assets";
import { features } from "../billing/plans";
import { appUrl } from "../mail/mailer";
import { statusForMembers } from "../status-page";
import { isStaff } from "../tickets/rules";
import { addComment, createTicket, TicketError, updateTicket, type Actor } from "../tickets/service";
import { authenticateApiKey, rateLimit, RATE_LIMIT, type ApiPrincipal } from "./keys";

/**
 * API REST v1 (offre Pro). Authentification « Authorization: Bearer deme_… », JSON en snake_case,
 * erreurs { error: { code, message } }. Décrite dans /api/v1/openapi.json.
 */

type Scope = "read" | "write";
const MAX_BODY = 1_000_000;

export function apiError(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  return Response.json({ error: { code, message } }, { status, headers });
}

const ERROR_STATUS: Record<string, [number, string]> = {
  not_found: [404, "Ressource introuvable"],
  forbidden: [403, "Action non autorisée pour cette clé"],
  invalid: [422, "Données invalides"],
  invalid_transition: [409, "Changement de statut impossible depuis le statut actuel"],
  file_too_large: [422, "Fichier trop volumineux"],
  file_type: [422, "Type de fichier non accepté"],
  duplicate: [409, "Doublon"],
};

function fromError(err: unknown): Response {
  if (err instanceof TicketError || err instanceof AssetError) {
    const [status, message] = ERROR_STATUS[err.code] ?? [400, "Requête invalide"];
    return apiError(status, err.code, message);
  }
  if (err instanceof BadRequest) return apiError(400, "bad_request", err.message);
  console.error("Erreur API", err);
  return apiError(500, "internal_error", "Erreur interne");
}

class BadRequest extends Error {}

/** Authentification, portée de la clé et limite de débit autour d'un point d'entrée. */
export async function withApi(req: Request, scope: Scope, handler: (p: ApiPrincipal) => Promise<Response>): Promise<Response> {
  const p = await authenticateApiKey(req.headers.get("authorization"));
  if (!p) return apiError(401, "unauthorized", "Clé d'API absente, invalide ou révoquée", { "WWW-Authenticate": "Bearer" });
  const wait = rateLimit(p.keyId);
  if (wait !== null) return apiError(429, "rate_limited", `Limite de ${RATE_LIMIT.requests} requêtes par minute atteinte`, { "Retry-After": String(wait) });
  if (scope === "write" && p.scope !== "write") return apiError(403, "insufficient_scope", "Cette clé est en lecture seule");
  try {
    return await handler(p);
  } catch (err) {
    return fromError(err);
  }
}

async function readJson(req: Request): Promise<Record<string, unknown>> {
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > MAX_BODY) throw new BadRequest("Corps de requête trop volumineux (1 Mo maximum)");
  const text = await req.text();
  if (text.length > MAX_BODY) throw new BadRequest("Corps de requête trop volumineux (1 Mo maximum)");
  try {
    const body = JSON.parse(text || "{}");
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
    return body as Record<string, unknown>;
  } catch {
    throw new BadRequest("JSON invalide : un objet est attendu");
  }
}

const str = (v: unknown) => (typeof v === "string" ? v : undefined);
const level = (v: unknown): Level | undefined => ((LEVELS as readonly number[]).includes(v as number) ? (v as Level) : undefined);
function requiredLevel(v: unknown): Level {
  const l = level(v);
  if (l === undefined) throw new TicketError("invalid", "niveau attendu : 1, 2 ou 3");
  return l;
}

/** Identifiant d'une personne de la structure à partir de son email (table globale : filtre explicite). */
async function userIdByEmail(actor: Actor, email: unknown, staffOnly = false): Promise<string> {
  const e = str(email)?.trim().toLowerCase();
  if (!e) throw new TicketError("invalid");
  const [u] = await getDb()
    .select({ id: user.id, role: user.role })
    .from(user)
    .where(and(eq(user.email, e), eq(user.tenantId, actor.tenantId)));
  if (!u || (staffOnly && !isStaff(u.role))) throw new TicketError("invalid", `utilisateur inconnu : ${e}`);
  return u.id;
}

type TicketRow = typeof tickets.$inferSelect;

async function serializeTickets(tenantId: string, rows: TicketRow[]) {
  const ids = [...new Set(rows.flatMap((r) => [r.requesterId, r.assigneeId]).filter(Boolean) as string[])];
  const people = ids.length
    ? await getDb()
        .select({ id: user.id, name: user.name, email: user.email })
        .from(user)
        .where(and(inArray(user.id, ids), eq(user.tenantId, tenantId)))
    : [];
  const byId = new Map(people.map((p) => [p.id, p]));
  const person = (id: string | null) => (id && byId.get(id) ? byId.get(id)! : null);
  return rows.map((t) => ({
    id: t.id,
    number: t.number,
    type: t.type,
    status: t.status,
    priority: t.priority,
    impact: t.impact,
    urgency: t.urgency,
    title: t.title,
    description: t.description,
    channel: t.channel,
    requester: person(t.requesterId),
    assignee: person(t.assigneeId),
    team_id: t.teamId,
    category_id: t.categoryId,
    response_due_at: t.responseDueAt,
    resolution_due_at: t.resolutionDueAt,
    resolved_at: t.resolvedAt,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    url: appUrl(`/app/tickets/${t.number}`),
  }));
}

async function ticketByNumber(actor: Actor, raw: string) {
  const number = Number(raw);
  if (!Number.isInteger(number) || number < 1) throw new TicketError("not_found");
  const [t] = await withTenant(actor.tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.number, number)));
  if (!t) throw new TicketError("not_found");
  return t;
}

// ─── Points d'entrée ───────────────────────────────────────────────────────

/** GET /api/v1/tickets?status=&type=&updated_since=&limit=&cursor= (du plus récent au plus ancien). */
export function listTicketsEndpoint(req: Request) {
  return withApi(req, "read", async ({ actor }) => {
    const q = new URL(req.url).searchParams;
    const limit = Math.min(100, Math.max(1, Number(q.get("limit") ?? 50) || 50));
    const where: SQL[] = [];
    const statuses = (q.get("status") ?? "").split(",").filter(Boolean);
    if (statuses.some((s) => !(TICKET_STATUSES as readonly string[]).includes(s))) throw new BadRequest("status inconnu");
    if (statuses.length) where.push(inArray(tickets.status, statuses as TicketStatus[]));
    const type = q.get("type");
    if (type) {
      if (!(TICKET_TYPES as readonly string[]).includes(type)) throw new BadRequest("type inconnu");
      where.push(eq(tickets.type, type as TicketType));
    }
    const since = q.get("updated_since");
    if (since) {
      const d = new Date(since);
      if (Number.isNaN(d.getTime())) throw new BadRequest("updated_since : date ISO 8601 attendue");
      where.push(gte(tickets.updatedAt, d));
    }
    const cursor = q.get("cursor");
    if (cursor) {
      if (!/^\d+$/.test(cursor)) throw new BadRequest("cursor invalide");
      where.push(lt(tickets.number, Number(cursor)));
    }
    const rows = await withTenant(actor.tenantId, (tx) =>
      tx
        .select()
        .from(tickets)
        .where(and(...where))
        .orderBy(desc(tickets.number))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    return Response.json({
      data: await serializeTickets(actor.tenantId, page),
      next_cursor: rows.length > limit ? String(page[page.length - 1].number) : null,
    });
  });
}

/**
 * POST /api/v1/tickets. En-tête facultatif « Idempotency-Key » : rejouer la même requête renvoie le ticket
 * déjà créé (200) au lieu d'en créer un second (201).
 */
export function createTicketEndpoint(req: Request) {
  return withApi(req, "write", async ({ actor }) => {
    const body = await readJson(req);
    const type = str(body.type) ?? "incident";
    if (!(TICKET_TYPES as readonly string[]).includes(type)) throw new TicketError("invalid");
    if (type === "change") throw new BadRequest("les changements se créent depuis l'interface (fenêtre et CAB)");
    const key = req.headers.get("idempotency-key") ?? undefined;
    if (key !== undefined && !/^[A-Za-z0-9-]{8,64}$/.test(key)) throw new BadRequest("Idempotency-Key : 8 à 64 caractères (lettres, chiffres, tirets)");
    if (key) {
      // Requête rejouée (réseau coupé, nouvelle tentative) : on renvoie le ticket déjà créé.
      const [existing] = await withTenant(actor.tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.submissionKey, key)));
      if (existing) return Response.json({ data: (await serializeTickets(actor.tenantId, [existing]))[0] }, { status: 200 });
    }
    const ticket = await createTicket(actor, {
      type: type as TicketType,
      title: str(body.title) ?? "",
      description: str(body.description),
      impact: level(body.impact),
      urgency: level(body.urgency),
      categoryId: str(body.category_id) ?? null,
      teamId: str(body.team_id) ?? null,
      requesterId: body.requester_email ? await userIdByEmail(actor, body.requester_email) : null,
      assigneeId: body.assignee_email ? await userIdByEmail(actor, body.assignee_email, true) : null,
      channel: "api",
      submissionKey: key,
    });
    const [data] = await serializeTickets(actor.tenantId, [ticket]);
    return Response.json({ data }, { status: 201 });
  });
}

/** GET /api/v1/tickets/{number} : le ticket et ses commentaires (notes internes comprises). */
export function getTicketEndpoint(req: Request, number: string) {
  return withApi(req, "read", async ({ actor }) => {
    const t = await ticketByNumber(actor, number);
    const comments = await withTenant(actor.tenantId, (tx) =>
      tx.select().from(ticketComments).where(eq(ticketComments.ticketId, t.id)).orderBy(asc(ticketComments.createdAt)),
    );
    const authors = new Map(
      (await getDb().select({ id: user.id, name: user.name }).from(user).where(eq(user.tenantId, actor.tenantId))).map((u) => [u.id, u.name]),
    );
    const [data] = await serializeTickets(actor.tenantId, [t]);
    return Response.json({
      data: {
        ...data,
        comments: comments.map((c) => ({
          id: c.id,
          author: c.authorId ? (authors.get(c.authorId) ?? null) : null,
          body: c.body,
          internal: c.isInternal,
          created_at: c.createdAt,
        })),
      },
    });
  });
}

/** PATCH /api/v1/tickets/{number} : statut, agent (par email, null pour désaffecter), impact, urgence. */
export function updateTicketEndpoint(req: Request, number: string) {
  return withApi(req, "write", async ({ actor }) => {
    const body = await readJson(req);
    const t = await ticketByNumber(actor, number);
    const patch: Parameters<typeof updateTicket>[2] = {};
    if (body.status !== undefined) {
      if (!(TICKET_STATUSES as readonly string[]).includes(body.status as string)) throw new TicketError("invalid");
      patch.status = body.status as TicketStatus;
    }
    if (body.assignee_email !== undefined) patch.assigneeId = body.assignee_email === null ? null : await userIdByEmail(actor, body.assignee_email, true);
    if (body.impact !== undefined) patch.impact = requiredLevel(body.impact);
    if (body.urgency !== undefined) patch.urgency = requiredLevel(body.urgency);
    if (Object.keys(patch).length === 0) throw new BadRequest("aucun champ modifiable : status, assignee_email, impact, urgency");
    await updateTicket(actor, t.id, patch);
    const [data] = await serializeTickets(actor.tenantId, [await ticketByNumber(actor, number)]);
    return Response.json({ data });
  });
}

/** POST /api/v1/tickets/{number}/comments { body, internal } */
export function addCommentEndpoint(req: Request, number: string) {
  return withApi(req, "write", async ({ actor }) => {
    const body = await readJson(req);
    const t = await ticketByNumber(actor, number);
    const comment = await addComment(actor, t.id, { body: str(body.body) ?? "", isInternal: body.internal === true });
    return Response.json({ data: { id: comment.id, internal: comment.isInternal, created_at: comment.createdAt } }, { status: 201 });
  });
}

/** GET /api/v1/assets?q=&type=&status= (parc, si l'offre l'inclut). */
export function listAssetsEndpoint(req: Request) {
  return withApi(req, "read", async ({ actor, plan }) => {
    if (!features(plan).assets) throw new TicketError("forbidden");
    const q = new URL(req.url).searchParams;
    const rows = await listAssets(actor, { q: q.get("q") ?? undefined, type: q.get("type") ?? undefined, status: q.get("status") ?? undefined });
    return Response.json({
      data: rows.map((a) => ({
        id: a.id,
        tag: a.tag,
        name: a.name,
        type: a.type,
        status: a.status,
        serial_number: a.serialNumber,
        manufacturer: a.manufacturer,
        model: a.model,
        location: a.location,
        assigned_to: a.assignedName,
        warranty_end: a.warrantyEnd,
        updated_at: a.updatedAt,
      })),
    });
  });
}

/** GET /api/v1/status : état des services et incidents en cours (pour un écran d'accueil, un intranet…). */
export function statusEndpoint(req: Request) {
  return withApi(req, "read", async ({ actor }) => {
    const s = await statusForMembers(actor);
    return Response.json({ data: { overall: s.overall, services: s.services, incidents: s.active } });
  });
}
