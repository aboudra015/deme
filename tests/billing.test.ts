import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { billingInvoices, tenants, user } from "@/db/schema";
import { setNafaFetch, verifyNafaSignature } from "@/server/billing/nafa";
import { features, PLAN_CATALOG } from "@/server/billing/plans";
import {
  canAddStaff,
  choosePlan,
  getBillingOverview,
  handleNafaWebhook,
  processTrials,
  switchToFree,
  syncAgentUsage,
} from "@/server/billing/service";
import { sentMails } from "@/server/mail/mailer";
import { inviteMember } from "@/server/members";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
const SECRET = "whsec_test_secret";
const DAY = 24 * 3600_000;

/** Faux Nafa Billing : garde en mémoire les appels et répond comme l'API v1. */
const nafa = {
  calls: [] as { method: string; path: string; body: Record<string, unknown> | null }[],
  subs: new Map<string, { id: string; external_id: string }>(),
  invoices: [] as Record<string, unknown>[],
  reset() {
    this.calls = [];
    this.subs.clear();
    this.invoices = [];
  },
};

function fakeFetch(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input));
  const path = url.pathname.replace(/^\/v1/, "");
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(String(init.body)) : null;
  nafa.calls.push({ method, path, body });
  const json = (status: number, data: unknown) =>
    Promise.resolve(new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } }));

  if (method === "POST" && (path === "/billable_metrics" || path === "/plans")) {
    return nafa.calls.filter((c) => c.path === path && c.body?.code === body.code).length > 1
      ? json(409, { error: "already_exists", message: "existe" })
      : json(201, {});
  }
  if (method === "POST" && path === "/customers") return json(201, { customer: body });
  if (method === "POST" && path === "/subscriptions") {
    const sub = { id: crypto.randomUUID(), external_id: body.external_id, status: "active" };
    nafa.subs.set(sub.external_id, sub);
    nafa.invoices.push({
      id: crypto.randomUUID(),
      number: `DEME-2026-00000${nafa.invoices.length + 1}`,
      status: "finalized",
      subscription_id: sub.id,
      total: body.plan_code === "deme_pro" ? 60000 : 25000,
      currency: "XOF",
      period_start: new Date().toISOString(),
      period_end: new Date(Date.now() + 30 * DAY).toISOString(),
      issued_at: new Date().toISOString(),
      paid_at: null,
      payment_url: `https://nafa.example/pay/${sub.id}`,
    });
    return json(201, { subscription: sub });
  }
  if (method === "DELETE" && path.startsWith("/subscriptions/")) return json(200, {});
  if (method === "GET" && path === "/invoices") return json(200, { invoices: nafa.invoices });
  if (method === "POST" && path === "/events") return json(201, {});
  return json(404, { error: "not_found", message: path });
}

function signed(payload: unknown, at = Date.now()) {
  const raw = JSON.stringify(payload);
  const t = Math.floor(at / 1000);
  const v1 = createHmac("sha256", SECRET).update(`${t}.${raw}`).digest("hex");
  return { raw, header: `t=${t},v1=${v1}` };
}

const tenantRow = async () => (await getDb().select().from(tenants).where(eq(tenants.id, s.tenantId)))[0];
const setTenant = (v: Partial<typeof tenants.$inferInsert>) => getDb().update(tenants).set(v).where(eq(tenants.id, s.tenantId));

beforeAll(async () => {
  s = await makeTenant("Facturation");
  process.env.NAFA_WEBHOOK_SECRET = SECRET;
});
beforeEach(() => {
  sentMails.length = 0;
  nafa.reset();
});
afterEach(() => {
  delete process.env.NAFA_API_URL;
  delete process.env.NAFA_API_KEY;
  setNafaFetch(null);
});
afterAll(async () => {
  delete process.env.NAFA_WEBHOOK_SECRET;
  await dropTenant(s.tenantId);
  await closeDb();
});

const withNafa = () => {
  process.env.NAFA_API_URL = "https://nafa.example";
  process.env.NAFA_API_KEY = "nafa_sk_test";
  setNafaFetch(fakeFetch as typeof fetch);
};

describe("offres", () => {
  it("Gratuit : sans SLA ni rapports, 2 agents maximum ; l'essai inclut tout", () => {
    expect(features("free")).toEqual({ sla: false, reports: false, catalog: false, assets: false, whatsapp: false, csat: false, statusPage: false, automation: false, itil: false, api: false });
    expect(features("trial")).toEqual({ sla: true, reports: true, catalog: true, assets: true, whatsapp: true, csat: true, statusPage: true, automation: true, itil: true, api: true });
    expect(PLAN_CATALOG.free.hardAgentLimit).toBe(2);
    expect(PLAN_CATALOG.essentiel.monthlyPrice).toBe(25_000);
  });

  it("en Gratuit, on ne peut plus inviter ni promouvoir un agent au-delà de 2 (les demandeurs restent possibles)", async () => {
    await setTenant({ plan: "free" });
    expect(await canAddStaff(s.tenantId)).toBe(false);
    await expect(inviteMember(s.admin, { name: "Agent 3", email: `a3-${crypto.randomUUID()}@x.ml`, role: "agent" })).rejects.toMatchObject({
      code: "agent_limit",
    });
    await expect(inviteMember(s.admin, { name: "Demandeur", email: `r-${crypto.randomUUID()}@x.ml`, role: "requester" })).resolves.toBeDefined();
    await setTenant({ plan: "trial" });
    expect(await canAddStaff(s.tenantId)).toBe(true);
  });
});

describe("fin d'essai", () => {
  it("rappel unique 3 jours avant, puis bascule en Gratuit à l'échéance, données conservées", async () => {
    const now = new Date();
    await setTenant({ plan: "trial", trialEndsAt: new Date(now.getTime() + 2 * DAY), trialReminderSentAt: null });
    let r = await processTrials(now);
    expect(r.reminded).toBeGreaterThanOrEqual(1);
    expect(sentMails.some((m) => m.subject.includes("se termine dans 3 jours"))).toBe(true);
    sentMails.length = 0;
    await processTrials(now);
    expect(sentMails.filter((m) => m.subject.includes("3 jours"))).toHaveLength(0);

    r = await processTrials(new Date(now.getTime() + 3 * DAY));
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect((await tenantRow()).plan).toBe("free");
    expect(sentMails.some((m) => m.subject === "Votre essai Demè est terminé")).toBe(true);
  });
});

describe("paiement via Nafa Billing", () => {
  it("refuse sans configuration et pour un non-administrateur", async () => {
    await expect(choosePlan(s.admin, "essentiel")).rejects.toMatchObject({ code: "not_configured" });
    withNafa();
    await expect(choosePlan(s.agent, "essentiel")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("crée catalogue, client et abonnement, puis renvoie le lien de paiement ; l'offre attend le paiement", async () => {
    withNafa();
    await setTenant({ plan: "free", billingStatus: "none", pendingPlan: null });
    const { paymentUrl } = await choosePlan(s.admin, "essentiel");
    expect(paymentUrl).toMatch(/^https:\/\/nafa\.example\/pay\//);

    const paths = nafa.calls.map((c) => `${c.method} ${c.path}`);
    expect(paths).toEqual([
      "POST /billable_metrics",
      "POST /plans",
      "POST /plans",
      "POST /customers",
      "POST /subscriptions",
      "GET /invoices",
    ]);
    const plan = nafa.calls.find((c) => c.path === "/plans" && c.body?.code === "deme_essentiel")!.body!;
    expect(plan).toMatchObject({ amount: 25000, interval: "monthly", pay_in_advance: true });
    expect((plan.charges as { properties: unknown }[])[0].properties).toEqual({ amount: 15000, package_size: 5, free_units: 5 });

    const t = await tenantRow();
    expect(t).toMatchObject({ plan: "free", pendingPlan: "essentiel", billingStatus: "pending" });
    const { invoices } = await getBillingOverview(s.admin);
    expect(invoices[0]).toMatchObject({ total: 25000, status: "finalized" });
  });

  it("active l'offre au paiement (webhook signé), une seule fois, et prévient l'administrateur", async () => {
    const t = await tenantRow();
    const [stored] = await withTenant(s.tenantId, (tx) => tx.select().from(billingInvoices));
    const inv = {
      id: stored.nafaInvoiceId,
      number: stored.number,
      status: "paid",
      subscription_id: t.nafaSubscriptionId,
      total: 25000,
      currency: "XOF",
      period_start: new Date().toISOString(),
      period_end: new Date(Date.now() + 30 * DAY).toISOString(),
      issued_at: new Date().toISOString(),
      paid_at: new Date().toISOString(),
      payment_url: stored.paymentUrl,
    };
    const { raw, header } = signed({ id: "evt_1", type: "invoice.paid", data: { invoice: inv } });

    expect(await handleNafaWebhook(raw, "t=1,v1=faux")).toBe(false);
    expect((await tenantRow()).plan).toBe("free");

    expect(await handleNafaWebhook(raw, header)).toBe(true);
    const after = await tenantRow();
    expect(after).toMatchObject({ plan: "essentiel", pendingPlan: null, billingStatus: "active" });
    expect(after.paidUntil).not.toBeNull();
    expect(sentMails.some((m) => m.subject.includes("offre essentiel activée"))).toBe(true);
    const [paid] = await withTenant(s.tenantId, (tx) => tx.select().from(billingInvoices));
    expect(paid.status).toBe("paid");
  });

  it("refuse une signature trop ancienne (rejeu)", () => {
    const { raw, header } = signed({ x: 1 }, Date.now() - 10 * 60_000);
    expect(verifyNafaSignature(raw, header, SECRET)).toBe(false);
  });

  it("envoie le nombre d'agents à Nafa (paquets supplémentaires), idempotent à l'heure", async () => {
    withNafa();
    const n = await syncAgentUsage(new Date("2026-12-01T10:15:00Z"));
    expect(n).toBeGreaterThanOrEqual(1);
    const t = await tenantRow();
    const event = nafa.calls.find((c) => c.path === "/events" && c.body?.external_subscription_id === t.nafaSubscriptionExternalId)!;
    expect(event.body).toMatchObject({
      code: "agents",
      properties: { count: 2 },
      transaction_id: `agents_${t.nafaSubscriptionExternalId}_2026-12-01T10`,
    });
  });

  it("impayé puis résiliation : bandeau, puis retour à Gratuit", async () => {
    const t = await tenantRow();
    let w = signed({ id: "evt_2", type: "subscription.past_due", data: { subscription: { id: t.nafaSubscriptionId } } });
    await handleNafaWebhook(w.raw, w.header);
    expect((await tenantRow()).billingStatus).toBe("past_due");
    w = signed({ id: "evt_3", type: "subscription.canceled", data: { subscription: { id: t.nafaSubscriptionId } } });
    await handleNafaWebhook(w.raw, w.header);
    expect(await tenantRow()).toMatchObject({ plan: "free", billingStatus: "canceled", nafaSubscriptionId: null });
  });

  it("ignore un webhook d'un abonnement inconnu", async () => {
    const w = signed({ id: "evt_4", type: "invoice.paid", data: { invoice: { id: "x", subscription_id: "inconnu" } } });
    expect(await handleNafaWebhook(w.raw, w.header)).toBe(true);
  });
});

describe("retour à Gratuit", () => {
  it("refusé tant qu'il y a plus de 2 agents", async () => {
    const id = crypto.randomUUID();
    await getDb().insert(user).values({ id, name: "Agent 3", email: `${id}@x.ml`, tenantId: s.tenantId, role: "agent" });
    await expect(switchToFree(s.admin)).rejects.toMatchObject({ code: "agent_limit" });
    await getDb().delete(user).where(eq(user.id, id));
    await switchToFree(s.admin);
    expect((await tenantRow()).plan).toBe("free");
  });
});
