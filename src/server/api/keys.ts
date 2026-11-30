import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { API_SCOPES, apiKeys, tenants, user, type ApiScope } from "@/db/schema";
import { features } from "../billing/plans";
import { isStaff } from "../tickets/rules";
import type { Actor } from "../tickets/service";

/**
 * Clés d'API. Format : deme_<structure>_<secret>, où <structure> est l'identifiant de la structure sans tirets
 * (pour retrouver la bonne base de données sous RLS avant toute recherche) et <secret> 32 octets aléatoires.
 * Seule l'empreinte SHA-256 de la clé est conservée.
 */

export class ApiKeyError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found") {
    super(code);
    this.name = "ApiKeyError";
  }
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const KEY_FORMAT = /^deme_([0-9a-f]{32})_([A-Za-z0-9_-]{43})$/;

function requireAdmin(actor: Actor, plan: Parameters<typeof features>[0]) {
  if (actor.role !== "admin" || !features(plan).api) throw new ApiKeyError("forbidden");
}

async function planOf(tenantId: string) {
  const [t] = await getDb().select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, tenantId));
  if (!t) throw new ApiKeyError("forbidden");
  return t.plan;
}

/** Crée une clé et renvoie la clé complète : elle ne sera plus jamais affichée. */
export async function createApiKey(actor: Actor, input: { name: string; scope: ApiScope }) {
  requireAdmin(actor, await planOf(actor.tenantId));
  const name = input.name?.trim() ?? "";
  if (name.length < 2 || name.length > 80 || !API_SCOPES.includes(input.scope)) throw new ApiKeyError("invalid");
  const key = `deme_${actor.tenantId.replace(/-/g, "")}_${randomBytes(32).toString("base64url")}`;
  const [row] = await withTenant(actor.tenantId, (tx) =>
    tx
      .insert(apiKeys)
      .values({
        tenantId: actor.tenantId,
        name,
        scope: input.scope,
        prefix: `${key.slice(0, 13)}…${key.slice(-4)}`,
        keyHash: sha256(key),
        userId: actor.userId,
      })
      .returning({ id: apiKeys.id }),
  );
  return { id: row.id, key };
}

export async function listApiKeys(actor: Actor) {
  requireAdmin(actor, await planOf(actor.tenantId));
  const rows = await withTenant(actor.tenantId, (tx) => tx.select().from(apiKeys).orderBy(desc(apiKeys.createdAt)));
  const owners = new Map(
    (await getDb().select({ id: user.id, name: user.name }).from(user).where(eq(user.tenantId, actor.tenantId))).map((u) => [
      u.id,
      u.name,
    ]),
  );
  // L'empreinte ne sort jamais du serveur.
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    prefix: r.prefix,
    scope: r.scope,
    lastUsedAt: r.lastUsedAt,
    revokedAt: r.revokedAt,
    createdAt: r.createdAt,
    ownerName: owners.get(r.userId) ?? "—",
  }));
}

export async function revokeApiKey(actor: Actor, id: string) {
  requireAdmin(actor, await planOf(actor.tenantId));
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiKeyError("not_found");
  await withTenant(actor.tenantId, (tx) =>
    tx.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.id, id), isNull(apiKeys.revokedAt))),
  );
}

export type ApiPrincipal = { actor: Actor; scope: ApiScope; keyId: string; plan: Parameters<typeof features>[0] };

/**
 * Authentifie l'en-tête « Authorization: Bearer <clé> ». La clé agit avec les droits de l'administrateur
 * qui l'a créée ; elle cesse de fonctionner s'il perd son rôle d'agent, est supprimé ou si l'offre n'inclut plus l'API.
 */
export async function authenticateApiKey(header: string | null): Promise<ApiPrincipal | null> {
  const key = header?.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const m = KEY_FORMAT.exec(key);
  if (!m) return null;
  const hex = m[1];
  const tenantId = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  const [row] = await withTenant(tenantId, (tx) =>
    tx
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.keyHash, sha256(key)), isNull(apiKeys.revokedAt))),
  );
  if (!row) return null;
  const db = getDb();
  const [[owner], [tenant]] = await Promise.all([
    db
      .select({ role: user.role })
      .from(user)
      .where(and(eq(user.id, row.userId), eq(user.tenantId, tenantId))),
    db.select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, tenantId)),
  ]);
  if (!owner || !isStaff(owner.role) || !tenant || !features(tenant.plan).api) return null;
  // Date de dernière utilisation : au plus une écriture par minute et par clé.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await withTenant(tenantId, (tx) => tx.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id)));
  }
  return { actor: { userId: row.userId, tenantId, role: owner.role }, scope: row.scope, keyId: row.id, plan: tenant.plan };
}

// ─── Limite de débit ───────────────────────────────────────────────────────

export const RATE_LIMIT = { requests: 120, windowMs: 60_000 };
const buckets = new Map<string, { count: number; resetAt: number }>();

/**
 * Fenêtre fixe de 120 requêtes par minute et par clé, en mémoire du processus (une instance sur Render).
 * Renvoie le nombre de secondes à attendre si la limite est atteinte, sinon null.
 */
export function rateLimit(keyId: string, now = Date.now()): number | null {
  const b = buckets.get(keyId);
  if (!b || b.resetAt <= now) {
    buckets.set(keyId, { count: 1, resetAt: now + RATE_LIMIT.windowMs });
    if (buckets.size > 10_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
    return null;
  }
  b.count++;
  return b.count > RATE_LIMIT.requests ? Math.ceil((b.resetAt - now) / 1000) : null;
}
