import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { categories, GLOBAL_TABLES_WITH_TENANT, teams, tenants, TENANT_TABLES } from "@/db/schema";

/**
 * Garde-fou principal du multi-tenant : un client ne doit JAMAIS voir ni modifier
 * les données d'un autre. Ces tests doivent rester verts à chaque pull request.
 */
describe("isolation des tenants (Row-Level Security)", () => {
  let a: string;
  let b: string;

  beforeAll(async () => {
    const db = getDb();
    const rows = await db
      .insert(tenants)
      .values([
        { name: "Structure A", slug: `rls-a-${crypto.randomUUID()}` },
        { name: "Structure B", slug: `rls-b-${crypto.randomUUID()}` },
      ])
      .returning({ id: tenants.id });
    [a, b] = rows.map((r) => r.id);
    await withTenant(a, (tx) => tx.insert(teams).values({ tenantId: a, name: "Équipe A" }));
    await withTenant(b, (tx) => tx.insert(teams).values({ tenantId: b, name: "Équipe B" }));
  });

  afterAll(async () => {
    const db = getDb();
    await db.execute(sql`delete from tenants where id in (${a}, ${b})`);
    await closeDb();
  });

  it("l'application ne se connecte pas avec un rôle qui contourne la RLS", async () => {
    const [role] = await getDb().execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
      sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(role.rolsuper).toBe(false);
    expect(role.rolbypassrls).toBe(false);
  });

  it("toutes les tables par tenant ont la RLS activée et forcée", async () => {
    const rows = await getDb().execute<{ relname: string; enabled: boolean; forced: boolean }>(
      sql`select relname, relrowsecurity as enabled, relforcerowsecurity as forced
          from pg_class where relkind = 'r' and relnamespace = 'public'::regnamespace`,
    );
    for (const table of TENANT_TABLES) {
      const row = rows.find((r) => r.relname === table);
      expect(row, `table ${table}`).toBeDefined();
      expect(row?.enabled, `RLS activée sur ${table}`).toBe(true);
      expect(row?.forced, `RLS forcée sur ${table}`).toBe(true);
    }
  });

  it("toute table portant tenant_id est déclarée dans TENANT_TABLES", async () => {
    const rows = await getDb().execute<{ table_name: string }>(
      sql`select table_name from information_schema.columns
          where table_schema = 'public' and column_name = 'tenant_id'`,
    );
    const globals = GLOBAL_TABLES_WITH_TENANT as readonly string[];
    expect(rows.map((r) => r.table_name).filter((n) => !globals.includes(n)).sort()).toEqual(
      [...TENANT_TABLES].sort(),
    );
  });

  it("chaque tenant ne voit que ses propres lignes", async () => {
    const seenByA = await withTenant(a, (tx) => tx.select({ name: teams.name }).from(teams));
    const seenByB = await withTenant(b, (tx) => tx.select({ name: teams.name }).from(teams));
    expect(seenByA.map((r) => r.name)).toEqual(["Équipe A"]);
    expect(seenByB.map((r) => r.name)).toEqual(["Équipe B"]);
  });

  it("sans contexte tenant, aucune ligne n'est visible", async () => {
    const rows = await getDb().select().from(teams);
    expect(rows).toHaveLength(0);
  });

  it("un tenant ne peut pas écrire pour le compte d'un autre", async () => {
    await expect(
      withTenant(a, (tx) => tx.insert(categories).values({ tenantId: b, name: "Intrusion" })),
    ).rejects.toThrow();
  });

  it("un tenant ne peut ni modifier ni supprimer les lignes d'un autre", async () => {
    const updated = await withTenant(a, (tx) =>
      tx.update(teams).set({ name: "Piraté" }).where(sql`tenant_id = ${b}`).returning(),
    );
    const deleted = await withTenant(a, (tx) => tx.delete(teams).where(sql`tenant_id = ${b}`).returning());
    expect(updated).toHaveLength(0);
    expect(deleted).toHaveLength(0);
    const stillThere = await withTenant(b, (tx) => tx.select({ name: teams.name }).from(teams));
    expect(stillThere.map((r) => r.name)).toEqual(["Équipe B"]);
  });

  it("refuse un identifiant de tenant mal formé", async () => {
    await expect(withTenant("' or 1=1 --", async () => null)).rejects.toThrow("tenant_id invalide");
  });
});
