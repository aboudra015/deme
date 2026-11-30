import { createHmac, timingSafeEqual } from "node:crypto";
import { EXTRA_PACK, PLAN_CATALOG } from "./plans";

/**
 * Client de l'API v1 de Nafa Billing (facturation + encaissement Wave / Orange Money).
 * Configuration : NAFA_API_URL, NAFA_API_KEY (clé « nafa_sk_… »), NAFA_WEBHOOK_SECRET (« whsec_… »).
 */

export class NafaError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
    this.name = "NafaError";
  }
}

export function nafaConfigured() {
  return Boolean(process.env.NAFA_API_URL && process.env.NAFA_API_KEY);
}

type FetchLike = typeof fetch;
let fetchImpl: FetchLike = (...args) => fetch(...args);
/** Pour les tests : remplace l'appel réseau. */
export function setNafaFetch(f: FetchLike | null) {
  fetchImpl = f ?? ((...args) => fetch(...args));
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const base = process.env.NAFA_API_URL?.replace(/\/$/, "");
  const key = process.env.NAFA_API_KEY;
  if (!base || !key) throw new NafaError(0, "not_configured", "Nafa Billing n'est pas configuré");
  const res = await fetchImpl(`${base}/v1${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", Accept: "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    // Format d'erreur Nafa : { error: "<code>", message: "<texte>" }
    const code = typeof json?.error === "string" ? json.error : (json?.error?.code ?? "error");
    throw new NafaError(res.status, code, json?.message ?? text);
  }
  return json as T;
}

export type NafaSubscription = { id: string; external_id: string; status: string };
export type NafaInvoice = {
  id: string;
  number: string;
  status: string;
  subscription_id: string | null;
  total: number;
  currency: string;
  period_start: string | null;
  period_end: string | null;
  issued_at: string | null;
  paid_at: string | null;
  payment_url: string | null;
};

const ignoreExisting = (err: unknown) => {
  if (err instanceof NafaError && err.status === 409) return;
  throw err;
};

/** Crée (une fois) la métrique « agents » et les plans Demè dans Nafa Billing. */
export async function ensureNafaCatalog() {
  await call("POST", "/billable_metrics", {
    code: "agents",
    name: "Agents actifs",
    aggregation: "max",
    field_name: "count",
  }).catch(ignoreExisting);
  for (const p of [PLAN_CATALOG.essentiel, PLAN_CATALOG.pro]) {
    await call("POST", "/plans", {
      code: p.nafaCode,
      name: `Demè ${p.plan === "pro" ? "Pro" : "Essentiel"}`,
      interval: "monthly",
      amount: p.monthlyPrice,
      pay_in_advance: true,
      trial_days: 0,
      charges: [
        {
          billable_metric_code: "agents",
          model: "package",
          properties: { amount: EXTRA_PACK.price, package_size: EXTRA_PACK.size, free_units: p.includedAgents },
        },
      ],
    }).catch(ignoreExisting);
  }
}

export async function upsertCustomer(input: { externalId: string; name: string; email?: string | null }) {
  return call("POST", "/customers", { external_id: input.externalId, name: input.name, email: input.email ?? null });
}

export async function createSubscription(input: { customerExternalId: string; planCode: string; externalId: string }) {
  const res = await call<{ subscription: NafaSubscription }>("POST", "/subscriptions", {
    external_customer_id: input.customerExternalId,
    plan_code: input.planCode,
    external_id: input.externalId,
  });
  return res.subscription;
}

export async function cancelSubscription(externalId: string) {
  await call("DELETE", `/subscriptions/${encodeURIComponent(externalId)}`).catch((err) => {
    if (err instanceof NafaError && err.status === 404) return;
    throw err;
  });
}

export async function invoicesForSubscription(subscriptionId: string) {
  const res = await call<{ invoices: NafaInvoice[] }>("GET", "/invoices");
  return res.invoices.filter((i) => i.subscription_id === subscriptionId);
}

/** Usage : nombre d'agents, envoyé au plus une fois par heure (idempotent par transaction_id). */
export async function reportAgents(subscriptionExternalId: string, count: number, at: Date) {
  const hour = at.toISOString().slice(0, 13);
  await call("POST", "/events", {
    transaction_id: `agents_${subscriptionExternalId}_${hour}`,
    external_subscription_id: subscriptionExternalId,
    code: "agents",
    properties: { count },
    timestamp: at.toISOString(),
  });
}

/** Vérifie l'en-tête X-Nafa-Signature : t=<horodatage>,v1=<HMAC-SHA256(secret, "<t>.<corps>")>. */
export function verifyNafaSignature(rawBody: string, header: string | null, secret: string, now = Date.now()) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(now / 1000 - t) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
  const a = Buffer.from(parts.v1);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
