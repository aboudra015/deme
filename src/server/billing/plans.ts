import type { Plan } from "@/db/schema";

/**
 * Catalogue des offres Demè (prix en FCFA par structure et par mois).
 * Gratuit : 2 agents, sans SLA ni rapports. Essai : tout inclus pendant 14 jours.
 * Au-delà des agents inclus (Essentiel, Pro) : 15 000 FCFA par paquet de 5 agents, facturé par Nafa Billing.
 */
/**
 * sla, reports, catalog, assets (parc), whatsapp, csat (satisfaction), statusPage, automation (règles, réponses types) :
 * Essentiel et plus ; itil (changements, problèmes), api (API REST et webhooks) : Pro et plus.
 */
export type Features = {
  sla: boolean;
  reports: boolean;
  catalog: boolean;
  assets: boolean;
  whatsapp: boolean;
  csat: boolean;
  statusPage: boolean;
  automation: boolean;
  itil: boolean;
  api: boolean;
};

export type PlanInfo = {
  plan: Plan;
  monthlyPrice: number | null; // null = sur devis
  includedAgents: number | null; // null = illimité
  /** Nombre d'agents (admins compris) au-delà duquel on ne peut plus en ajouter. */
  hardAgentLimit: number | null;
  features: Features;
  /** Code du plan dans Nafa Billing (offres payables en ligne). */
  nafaCode?: string;
};

export const EXTRA_PACK = { size: 5, price: 15_000 } as const;

export const PLAN_CATALOG: Record<Plan, PlanInfo> = {
  trial: { plan: "trial", monthlyPrice: 0, includedAgents: null, hardAgentLimit: null, features: { sla: true, reports: true, catalog: true, assets: true, whatsapp: true, csat: true, statusPage: true, automation: true, itil: true, api: true } },
  free: { plan: "free", monthlyPrice: 0, includedAgents: 2, hardAgentLimit: 2, features: { sla: false, reports: false, catalog: false, assets: false, whatsapp: false, csat: false, statusPage: false, automation: false, itil: false, api: false } },
  essentiel: {
    plan: "essentiel",
    monthlyPrice: 25_000,
    includedAgents: 5,
    hardAgentLimit: null,
    features: { sla: true, reports: true, catalog: true, assets: true, whatsapp: true, csat: true, statusPage: true, automation: true, itil: false, api: false },
    nafaCode: "deme_essentiel",
  },
  pro: {
    plan: "pro",
    monthlyPrice: 60_000,
    includedAgents: 15,
    hardAgentLimit: null,
    features: { sla: true, reports: true, catalog: true, assets: true, whatsapp: true, csat: true, statusPage: true, automation: true, itil: true, api: true },
    nafaCode: "deme_pro",
  },
  souverain: { plan: "souverain", monthlyPrice: null, includedAgents: null, hardAgentLimit: null, features: { sla: true, reports: true, catalog: true, assets: true, whatsapp: true, csat: true, statusPage: true, automation: true, itil: true, api: true } },
};

export const PAYABLE_PLANS = ["essentiel", "pro"] as const;
export type PayablePlan = (typeof PAYABLE_PLANS)[number];

export function features(plan: Plan): Features {
  return PLAN_CATALOG[plan].features;
}

export function formatFcfa(amount: number, locale = "fr") {
  return `${new Intl.NumberFormat(locale === "fr" ? "fr-FR" : "en-GB").format(amount)} FCFA`;
}
