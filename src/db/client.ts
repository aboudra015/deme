import { sql } from "drizzle-orm";
import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

export type Db = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { demeSql?: postgres.Sql; demeDb?: Db };

function createDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL n'est pas défini");
  const client = globalForDb.demeSql ?? postgres(url, { max: 10, prepare: false });
  globalForDb.demeSql = client;
  return drizzle(client, { schema, casing: "snake_case" });
}

/** Connexion partagée (créée au premier usage, réutilisée en développement). */
export function getDb(): Db {
  if (!globalForDb.demeDb) globalForDb.demeDb = createDb();
  return globalForDb.demeDb;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Exécute `fn` dans une transaction où PostgreSQL ne laisse voir que les lignes du tenant.
 * C'est le SEUL moyen d'accéder aux tables par tenant : sans ce contexte, la RLS ne renvoie rien
 * et refuse toute écriture.
 */
export async function withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!UUID_RE.test(tenantId)) throw new Error("tenant_id invalide");
  return getDb().transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}

/** Ferme la connexion (scripts et tests). */
export async function closeDb() {
  await globalForDb.demeSql?.end();
  globalForDb.demeSql = undefined;
  globalForDb.demeDb = undefined;
}
