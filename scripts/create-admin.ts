import "dotenv/config";
import { closeDb } from "../src/db/client";
import { createTenantWithAdmin } from "../src/server/tenants";

/**
 * Création du premier administrateur sans navigateur (installation automatisée de l'offre Souverain) :
 *   ORGANIZATION="Mairie de Kati" ADMIN_NAME="Awa Diallo" ADMIN_EMAIL=awa@… ADMIN_PASSWORD=… node dist/create-admin.mjs
 * Échoue si l'installation a déjà une structure (l'inscription est alors fermée).
 */
async function main() {
  const res = await createTenantWithAdmin({
    organization: process.env.ORGANIZATION,
    name: process.env.ADMIN_NAME,
    email: process.env.ADMIN_EMAIL,
    password: process.env.ADMIN_PASSWORD,
  });
  if (!res.ok) {
    const why = {
      invalid: "champs invalides (nom de la structure, nom, email, mot de passe de 8 caractères minimum)",
      email_taken: "un compte existe déjà avec cet email",
      closed: "une structure existe déjà sur cette installation",
      unknown: "erreur inattendue (voir le journal)",
    }[res.error];
    console.error(`Création impossible : ${why}.`);
    process.exitCode = 1;
    return;
  }
  console.log(`Structure et administrateur créés (${process.env.ADMIN_EMAIL}).`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
