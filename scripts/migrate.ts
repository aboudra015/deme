import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL n'est pas défini");
  const client = postgres(url, { max: 1, onnotice: () => {} });

  // Garde-fou : un rôle SUPERUSER ou BYPASSRLS ignorerait l'isolation entre clients.
  const [role] = await client<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
    select rolsuper, rolbypassrls from pg_roles where rolname = current_user`;
  if ((role.rolsuper || role.rolbypassrls) && process.env.ALLOW_RLS_BYPASS_ROLE !== "1") {
    await client.end();
    throw new Error(
      "Le rôle PostgreSQL de DATABASE_URL contourne la Row-Level Security (SUPERUSER ou BYPASSRLS). " +
        "Utilisez un rôle ordinaire (voir .env.example).",
    );
  }

  await migrate(drizzle(client), { migrationsFolder: "./drizzle" });
  await client.end();
  console.log("Migrations appliquées.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
