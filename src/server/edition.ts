import { count } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tenants } from "@/db/schema";

/**
 * Édition de Demè. « saas » (par défaut) : plusieurs structures, essai et paiement par Nafa Billing.
 * « souverain » (DEME_EDITION=souverain) : installation chez le client (Docker), une seule structure,
 * offre Souverain (tout inclus), ni essai ni facturation ; l'inscription ne sert qu'à créer le premier administrateur.
 */
export function isSovereign(): boolean {
  return process.env.DEME_EDITION === "souverain";
}

/** Version affichée (santé du service, pied de page) : fixée à la construction de l'image. */
export function appVersion(): string {
  return process.env.DEME_VERSION || "dev";
}

/** Souverain : l'inscription n'est ouverte que tant qu'aucune structure n'existe (première installation). */
export async function signupOpen(): Promise<boolean> {
  if (!isSovereign()) return true;
  const [{ n }] = await getDb().select({ n: count() }).from(tenants);
  return n === 0;
}
