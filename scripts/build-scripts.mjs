// Regroupe les scripts d'exploitation (migrations, tâche planifiée, création de l'administrateur) en fichiers
// Node autonomes dans dist/ : l'image Docker n'embarque ni tsx ni les dépendances de développement.
import { build } from "esbuild";

await build({
  entryPoints: { migrate: "scripts/migrate.ts", cron: "scripts/cron.ts", "create-admin": "scripts/create-admin.ts" },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: false,
  legalComments: "none",
  // Modules CommonJS appelant require() à l'intérieur d'un fichier ESM.
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  // « server-only » protège le code serveur dans Next ; hors de Next, il n'a pas lieu d'être.
  alias: { "server-only": "./scripts/empty.mjs" },
  logLevel: "warning",
});
console.log("Scripts regroupés dans dist/.");
