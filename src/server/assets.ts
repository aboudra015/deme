import { and, asc, desc, eq, ilike, inArray, isNotNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb, withTenant, type Tx } from "@/db/client";
import {
  ASSET_STATUSES,
  ASSET_TYPES,
  assetRelations,
  assets,
  RELATION_KINDS,
  ticketAssets,
  ticketEvents,
  tickets,
  user,
  type AssetStatus,
  type AssetType,
  type RelationKind,
} from "@/db/schema";
import { isStaff } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Parc informatique (CMDB légère) : actifs, relations de dépendance et rattachement aux tickets.
 * Gestion réservée aux agents ; un demandeur ne voit que les équipements qui lui sont attribués.
 */

export class AssetError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found" | "duplicate") {
    super(code);
    this.name = "AssetError";
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

function requireStaff(actor: Actor) {
  if (!isStaff(actor.role)) throw new AssetError("forbidden");
}

export type AssetInput = {
  tag?: string | null;
  name: string;
  type: AssetType;
  status: AssetStatus;
  serialNumber?: string | null;
  manufacturer?: string | null;
  model?: string | null;
  location?: string | null;
  assignedToId?: string | null;
  purchaseDate?: string | null;
  warrantyEnd?: string | null;
  notes?: string | null;
};

const clean = (v: string | null | undefined, max = 200) => {
  const s = (v ?? "").trim();
  if (s.length > max) throw new AssetError("invalid");
  return s || null;
};

/** Valide et normalise une saisie d'actif (partagé avec l'import GLPI). */
export function normalizeAsset(input: AssetInput) {
  const name = (input.name ?? "").trim();
  if (name.length < 2 || name.length > 200) throw new AssetError("invalid");
  if (!ASSET_TYPES.includes(input.type) || !ASSET_STATUSES.includes(input.status)) throw new AssetError("invalid");
  const purchaseDate = clean(input.purchaseDate, 10);
  const warrantyEnd = clean(input.warrantyEnd, 10);
  if ((purchaseDate && !isDate(purchaseDate)) || (warrantyEnd && !isDate(warrantyEnd))) throw new AssetError("invalid");
  return {
    tag: clean(input.tag, 60),
    name,
    type: input.type,
    status: input.status,
    serialNumber: clean(input.serialNumber),
    manufacturer: clean(input.manufacturer),
    model: clean(input.model),
    location: clean(input.location),
    assignedToId: clean(input.assignedToId, 100),
    purchaseDate,
    warrantyEnd,
    notes: (input.notes ?? "").slice(0, 5000),
  };
}

/** Vérifie que l'utilisateur appartient bien à la structure (table globale `user`, filtre explicite). */
export async function assertMember(tenantId: string, userId: string) {
  const [u] = await getDb()
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, userId), eq(user.tenantId, tenantId)));
  if (!u) throw new AssetError("invalid");
}

async function namesOf(tenantId: string, ids: (string | null)[]) {
  const list = [...new Set(ids.filter(Boolean) as string[])];
  if (!list.length) return new Map<string, string>();
  const rows = await getDb()
    .select({ id: user.id, name: user.name })
    .from(user)
    .where(and(inArray(user.id, list), eq(user.tenantId, tenantId)));
  return new Map(rows.map((r) => [r.id, r.name]));
}

/** Violation d'unicité PostgreSQL (Drizzle l'enveloppe dans `cause`). */
const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: string; cause?: unknown } | null;
  return !!e && typeof e === "object" && (e.code === "23505" || (e.cause !== undefined && isUniqueViolation(e.cause)));
};

export type AssetFilters = {
  q?: string;
  type?: string;
  status?: string;
  assignedToId?: string;
  /** Garantie expirée ou expirant dans les 30 jours. */
  warranty?: boolean;
};

export async function listAssets(actor: Actor, filters: AssetFilters = {}) {
  requireStaff(actor);
  const where: (SQL | undefined)[] = [];
  const q = filters.q?.trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      or(ilike(assets.name, like), ilike(assets.tag, like), ilike(assets.serialNumber, like), ilike(assets.model, like), ilike(assets.location, like)),
    );
  }
  if (filters.type && (ASSET_TYPES as readonly string[]).includes(filters.type)) where.push(eq(assets.type, filters.type as AssetType));
  if (filters.status && (ASSET_STATUSES as readonly string[]).includes(filters.status))
    where.push(eq(assets.status, filters.status as AssetStatus));
  else where.push(ne(assets.status, "retired"));
  if (filters.assignedToId) where.push(eq(assets.assignedToId, filters.assignedToId));
  if (filters.warranty) {
    where.push(isNotNull(assets.warrantyEnd), lte(assets.warrantyEnd, sql`(current_date + 30)`));
  }
  const rows = await withTenant(actor.tenantId, (tx) =>
    tx
      .select()
      .from(assets)
      .where(and(...where))
      .orderBy(asc(assets.name))
      .limit(500),
  );
  const names = await namesOf(actor.tenantId, rows.map((r) => r.assignedToId));
  return rows.map((r) => ({ ...r, assignedName: r.assignedToId ? (names.get(r.assignedToId) ?? null) : null }));
}

/** Compteurs pour l'en-tête de la page Parc. */
export async function assetStats(actor: Actor) {
  requireStaff(actor);
  return withTenant(actor.tenantId, async (tx) => {
    const [r] = await tx
      .select({
        total: sql<number>`count(*) filter (where ${assets.status} <> 'retired')::int`,
        inStock: sql<number>`count(*) filter (where ${assets.status} = 'in_stock')::int`,
        maintenance: sql<number>`count(*) filter (where ${assets.status} = 'maintenance')::int`,
        warranty: sql<number>`count(*) filter (where ${assets.status} <> 'retired' and ${assets.warrantyEnd} <= current_date + 30)::int`,
      })
      .from(assets);
    return r;
  });
}

export async function getAsset(actor: Actor, id: string) {
  requireStaff(actor);
  if (!isUuid(id)) throw new AssetError("not_found");
  const data = await withTenant(actor.tenantId, async (tx) => {
    const [a] = await tx.select().from(assets).where(eq(assets.id, id));
    if (!a) throw new AssetError("not_found");
    const [outgoing, incoming, linked] = await Promise.all([
      tx
        .select({ id: assetRelations.id, kind: assetRelations.kind, assetId: assets.id, name: assets.name, tag: assets.tag })
        .from(assetRelations)
        .innerJoin(assets, eq(assets.id, assetRelations.targetId))
        .where(eq(assetRelations.sourceId, id))
        .orderBy(asc(assets.name)),
      tx
        .select({ id: assetRelations.id, kind: assetRelations.kind, assetId: assets.id, name: assets.name, tag: assets.tag })
        .from(assetRelations)
        .innerJoin(assets, eq(assets.id, assetRelations.sourceId))
        .where(eq(assetRelations.targetId, id))
        .orderBy(asc(assets.name)),
      tx
        .select({ id: tickets.id, number: tickets.number, title: tickets.title, status: tickets.status, type: tickets.type, createdAt: tickets.createdAt })
        .from(ticketAssets)
        .innerJoin(tickets, eq(tickets.id, ticketAssets.ticketId))
        .where(eq(ticketAssets.assetId, id))
        .orderBy(desc(tickets.createdAt))
        .limit(50),
    ]);
    return { asset: a, outgoing, incoming, tickets: linked };
  });
  const names = await namesOf(actor.tenantId, [data.asset.assignedToId]);
  return { ...data, assignedName: data.asset.assignedToId ? (names.get(data.asset.assignedToId) ?? null) : null };
}

export async function saveAsset(actor: Actor, id: string | null, input: AssetInput) {
  requireStaff(actor);
  if (id !== null && !isUuid(id)) throw new AssetError("not_found");
  const values = normalizeAsset(input);
  if (values.assignedToId) await assertMember(actor.tenantId, values.assignedToId);
  try {
    return await withTenant(actor.tenantId, async (tx) => {
      if (id) {
        const [row] = await tx
          .update(assets)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(assets.id, id))
          .returning({ id: assets.id });
        if (!row) throw new AssetError("not_found");
        return row;
      }
      const [row] = await tx
        .insert(assets)
        .values({ ...values, tenantId: actor.tenantId })
        .returning({ id: assets.id });
      return row;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AssetError("duplicate");
    throw err;
  }
}

export async function deleteAsset(actor: Actor, id: string) {
  if (actor.role !== "admin") throw new AssetError("forbidden");
  if (!isUuid(id)) throw new AssetError("not_found");
  await withTenant(actor.tenantId, async (tx) => {
    const r = await tx.delete(assets).where(eq(assets.id, id)).returning({ id: assets.id });
    if (!r.length) throw new AssetError("not_found");
  });
}

export async function addRelation(actor: Actor, sourceId: string, targetId: string, kind: RelationKind) {
  requireStaff(actor);
  if (!isUuid(sourceId) || !isUuid(targetId) || sourceId === targetId || !RELATION_KINDS.includes(kind)) throw new AssetError("invalid");
  await withTenant(actor.tenantId, async (tx) => {
    const found = await tx.select({ id: assets.id }).from(assets).where(inArray(assets.id, [sourceId, targetId]));
    if (found.length !== 2) throw new AssetError("not_found");
    await tx.insert(assetRelations).values({ tenantId: actor.tenantId, sourceId, targetId, kind }).onConflictDoNothing();
  });
}

export async function removeRelation(actor: Actor, relationId: string) {
  requireStaff(actor);
  if (!isUuid(relationId)) throw new AssetError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(assetRelations).where(eq(assetRelations.id, relationId)));
}

/** Liste courte pour les menus déroulants (agents). */
export async function assetOptions(actor: Actor) {
  requireStaff(actor);
  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({ id: assets.id, name: assets.name, tag: assets.tag })
      .from(assets)
      .where(ne(assets.status, "retired"))
      .orderBy(asc(assets.name))
      .limit(1000),
  );
}

/** Équipements attribués à l'utilisateur (proposés quand il ouvre un ticket). */
export async function myAssets(actor: Actor) {
  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({ id: assets.id, name: assets.name, tag: assets.tag, type: assets.type })
      .from(assets)
      .where(and(eq(assets.assignedToId, actor.userId), ne(assets.status, "retired")))
      .orderBy(asc(assets.name)),
  );
}

export const assetLabel = (a: { name: string; tag: string | null }) => (a.tag ? `${a.tag} — ${a.name}` : a.name);

async function loadTicketFor(tx: Tx, actor: Actor, ticketId: string) {
  const [t] = await tx.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!t || (!isStaff(actor.role) && t.requesterId !== actor.userId)) throw new AssetError("not_found");
  return t;
}

/**
 * Rattache un actif à un ticket. Un demandeur ne peut rattacher qu'un équipement qui lui est attribué,
 * et seulement à son propre ticket.
 */
export async function linkAsset(actor: Actor, ticketId: string, assetId: string) {
  if (!isUuid(ticketId) || !isUuid(assetId)) throw new AssetError("not_found");
  await withTenant(actor.tenantId, async (tx) => {
    await loadTicketFor(tx, actor, ticketId);
    const [a] = await tx.select().from(assets).where(eq(assets.id, assetId));
    if (!a || (!isStaff(actor.role) && a.assignedToId !== actor.userId)) throw new AssetError("not_found");
    const inserted = await tx
      .insert(ticketAssets)
      .values({ tenantId: actor.tenantId, ticketId, assetId })
      .onConflictDoNothing()
      .returning({ id: ticketAssets.id });
    if (inserted.length) {
      await tx.insert(ticketEvents).values({
        tenantId: actor.tenantId,
        ticketId,
        actorId: actor.userId,
        type: "asset_linked",
        toValue: assetLabel(a),
      });
      await tx.update(tickets).set({ updatedAt: new Date() }).where(eq(tickets.id, ticketId));
    }
  });
}

export async function unlinkAsset(actor: Actor, ticketId: string, assetId: string) {
  requireStaff(actor);
  if (!isUuid(ticketId) || !isUuid(assetId)) throw new AssetError("not_found");
  await withTenant(actor.tenantId, async (tx) => {
    await loadTicketFor(tx, actor, ticketId);
    const removed = await tx
      .delete(ticketAssets)
      .where(and(eq(ticketAssets.ticketId, ticketId), eq(ticketAssets.assetId, assetId)))
      .returning({ id: ticketAssets.id });
    if (!removed.length) return;
    const [a] = await tx.select().from(assets).where(eq(assets.id, assetId));
    await tx.insert(ticketEvents).values({
      tenantId: actor.tenantId,
      ticketId,
      actorId: actor.userId,
      type: "asset_unlinked",
      fromValue: a ? assetLabel(a) : null,
    });
  });
}

/**
 * Actifs d'un ticket et, pour les agents, actifs impactés : ceux qui dépendent (directement ou non,
 * jusqu'à 3 niveaux) d'un actif rattaché — ex. l'imprimante reliée au switch en panne.
 */
export async function ticketAssetsFor(actor: Actor, ticketId: string) {
  if (!isUuid(ticketId)) throw new AssetError("not_found");
  return withTenant(actor.tenantId, async (tx) => {
    await loadTicketFor(tx, actor, ticketId);
    const linked = await tx
      .select({ id: assets.id, name: assets.name, tag: assets.tag, type: assets.type, status: assets.status })
      .from(ticketAssets)
      .innerJoin(assets, eq(assets.id, ticketAssets.assetId))
      .where(eq(ticketAssets.ticketId, ticketId))
      .orderBy(asc(assets.name));
    if (!linked.length || !isStaff(actor.role)) return { linked, impacted: [] };
    const ids = linked.map((l) => l.id);
    const impacted = await tx.execute<{ id: string; name: string; tag: string | null; depth: number }>(sql`
      with recursive dep(id, depth) as (
        select r.source_id, 1 from asset_relations r
         where r.target_id in ${sql`(${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`}
        union
        select r.source_id, dep.depth + 1 from asset_relations r join dep on r.target_id = dep.id
         where dep.depth < 3
      )
      select a.id, a.name, a.tag, min(dep.depth)::int as depth
        from dep join assets a on a.id = dep.id
       where a.id not in ${sql`(${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`}
       group by a.id, a.name, a.tag
       order by depth, a.name
       limit 50`);
    return { linked, impacted: [...impacted] };
  });
}
