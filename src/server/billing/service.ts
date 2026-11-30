import { and, desc, eq, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { isSovereign } from "../edition";
import { getDb, withTenant } from "@/db/client";
import { billingInvoices, tenants, user, type Plan } from "@/db/schema";
import { appUrl, sendMail } from "../mail/mailer";
import type { Actor } from "../tickets/service";
import {
  cancelSubscription,
  createSubscription,
  ensureNafaCatalog,
  invoicesForSubscription,
  nafaConfigured,
  NafaError,
  reportAgents,
  upsertCustomer,
  verifyNafaSignature,
  type NafaInvoice,
} from "./nafa";
import { PAYABLE_PLANS, PLAN_CATALOG, type PayablePlan } from "./plans";

/**
 * Cycle de vie commercial d'une structure : essai → offre payante (via Nafa Billing) ou Gratuit.
 * L'offre payante n'est activée qu'au PAIEMENT de la première facture (webhook invoice.paid).
 */

export class BillingError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_configured" | "provider" | "agent_limit") {
    super(code);
    this.name = "BillingError";
  }
}

type Tenant = typeof tenants.$inferSelect;

async function loadTenant(tenantId: string): Promise<Tenant> {
  const [t] = await getDb().select().from(tenants).where(eq(tenants.id, tenantId));
  return t;
}

export async function staffCount(tenantId: string) {
  const rows = await getDb()
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.tenantId, tenantId), inArray(user.role, ["admin", "agent"])));
  return rows.length;
}

/** Peut-on ajouter un agent ou un administrateur de plus ? (limite stricte de l'offre Gratuit) */
export async function canAddStaff(tenantId: string) {
  const t = await loadTenant(tenantId);
  const limit = PLAN_CATALOG[t.plan].hardAgentLimit;
  return limit === null || (await staffCount(tenantId)) < limit;
}

export async function getBillingOverview(actor: Actor) {
  if (actor.role !== "admin") throw new BillingError("forbidden");
  const [tenant, staff, invoices] = await Promise.all([
    loadTenant(actor.tenantId),
    staffCount(actor.tenantId),
    withTenant(actor.tenantId, (tx) =>
      tx.select().from(billingInvoices).orderBy(desc(billingInvoices.issuedAt)).limit(24),
    ),
  ]);
  return { tenant, staff, invoices, onlinePayment: nafaConfigured() };
}

async function storeInvoice(tenantId: string, inv: NafaInvoice) {
  const values = {
    tenantId,
    nafaInvoiceId: inv.id,
    number: inv.number,
    status: inv.status,
    total: inv.total,
    currency: inv.currency ?? "XOF",
    paymentUrl: inv.payment_url,
    periodStart: inv.period_start ? new Date(inv.period_start) : null,
    periodEnd: inv.period_end ? new Date(inv.period_end) : null,
    issuedAt: inv.issued_at ? new Date(inv.issued_at) : new Date(),
    paidAt: inv.paid_at ? new Date(inv.paid_at) : null,
  };
  await withTenant(tenantId, (tx) =>
    tx
      .insert(billingInvoices)
      .values(values)
      .onConflictDoUpdate({
        target: billingInvoices.nafaInvoiceId,
        set: { status: values.status, paidAt: values.paidAt, paymentUrl: values.paymentUrl },
      }),
  );
}

/**
 * L'administrateur choisit une offre payante : abonnement créé dans Nafa Billing, première facture
 * émise d'avance. Renvoie le lien de paiement (Wave / Orange Money).
 */
export async function choosePlan(actor: Actor, plan: PayablePlan): Promise<{ paymentUrl: string | null }> {
  // Souverain : l'offre est acquise, on ne la change pas (ni vers le haut ni vers Gratuit).
  if (actor.role !== "admin" || isSovereign()) throw new BillingError("forbidden");
  if (!(PAYABLE_PLANS as readonly string[]).includes(plan)) throw new BillingError("invalid");
  if (!nafaConfigured()) throw new BillingError("not_configured");
  const tenant = await loadTenant(actor.tenantId);
  const [admin] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, actor.userId));

  try {
    await ensureNafaCatalog();
    await upsertCustomer({ externalId: tenant.id, name: tenant.name, email: admin?.email });
    // Un seul abonnement à la fois : l'ancien est résilié (Nafa émet la facture finale).
    if (tenant.nafaSubscriptionExternalId) await cancelSubscription(tenant.nafaSubscriptionExternalId);
    const externalId = `deme_${tenant.id}_${Date.now()}`;
    const sub = await createSubscription({
      customerExternalId: tenant.id,
      planCode: PLAN_CATALOG[plan].nafaCode!,
      externalId,
    });
    await getDb()
      .update(tenants)
      .set({
        pendingPlan: plan,
        billingStatus: tenant.billingStatus === "active" ? "active" : "pending",
        nafaSubscriptionId: sub.id,
        nafaSubscriptionExternalId: externalId,
      })
      .where(eq(tenants.id, tenant.id));

    const invoices = await invoicesForSubscription(sub.id);
    for (const inv of invoices) await storeInvoice(tenant.id, inv);
    const open = invoices.find((i) => i.status === "finalized");
    return { paymentUrl: open?.payment_url ?? null };
  } catch (err) {
    if (err instanceof NafaError) {
      console.error("Nafa Billing", err.status, err.code, err.message);
      throw new BillingError(err.code === "not_configured" ? "not_configured" : "provider");
    }
    throw err;
  }
}

/** Passage à l'offre Gratuit (résilie l'abonnement payant éventuel). */
export async function switchToFree(actor: Actor) {
  // Souverain : l'offre est acquise, on ne la change pas (ni vers le haut ni vers Gratuit).
  if (actor.role !== "admin" || isSovereign()) throw new BillingError("forbidden");
  const tenant = await loadTenant(actor.tenantId);
  if ((await staffCount(tenant.id)) > PLAN_CATALOG.free.hardAgentLimit!) throw new BillingError("agent_limit");
  if (tenant.nafaSubscriptionExternalId && nafaConfigured()) {
    await cancelSubscription(tenant.nafaSubscriptionExternalId).catch((err) => {
      console.error("Résiliation Nafa", err);
    });
  }
  await getDb()
    .update(tenants)
    .set({ plan: "free", pendingPlan: null, billingStatus: "canceled", nafaSubscriptionId: null, nafaSubscriptionExternalId: null })
    .where(eq(tenants.id, tenant.id));
}

// ─── Webhooks Nafa Billing ─────────────────────────────────────────────────

type WebhookPayload = {
  id: string;
  type: string;
  data: { invoice?: NafaInvoice; subscription?: { id: string; external_id?: string; status?: string } };
};

async function tenantForSubscription(subscriptionId: string | null | undefined) {
  if (!subscriptionId) return null;
  const [t] = await getDb().select().from(tenants).where(eq(tenants.nafaSubscriptionId, subscriptionId));
  return t ?? null;
}

async function adminEmails(tenantId: string) {
  return getDb()
    .select({ email: user.email, name: user.name })
    .from(user)
    .where(and(eq(user.tenantId, tenantId), eq(user.role, "admin")));
}

/** Traite un webhook signé. Renvoie false si la signature est invalide. */
export async function handleNafaWebhook(rawBody: string, signature: string | null) {
  if (!verifyNafaSignature(rawBody, signature, process.env.NAFA_WEBHOOK_SECRET ?? "")) return false;
  const event = JSON.parse(rawBody) as WebhookPayload;
  const db = getDb();

  if (event.type === "invoice.created" || event.type === "invoice.paid") {
    const inv = event.data.invoice;
    const tenant = await tenantForSubscription(inv?.subscription_id);
    if (!inv || !tenant) return true;
    await storeInvoice(tenant.id, inv);
    if (event.type === "invoice.paid") {
      const plan: Plan = tenant.pendingPlan ?? tenant.plan;
      await db
        .update(tenants)
        .set({
          plan,
          pendingPlan: null,
          billingStatus: "active",
          paidUntil: inv.period_end ? new Date(inv.period_end) : tenant.paidUntil,
        })
        .where(eq(tenants.id, tenant.id));
      if (tenant.pendingPlan) {
        for (const a of await adminEmails(tenant.id)) {
          await sendMail({
            to: a.email,
            subject: tenant.locale === "fr" ? `Demè : offre ${plan} activée` : `Demè: ${plan} plan activated`,
            text:
              tenant.locale === "fr"
                ? `Bonjour ${a.name},\n\nMerci ! Le paiement de la facture ${inv.number} est bien reçu : l'offre ${plan} de ${tenant.name} est active.\n\nVotre abonnement : ${appUrl("/app/billing")}`
                : `Hello ${a.name},\n\nThank you! Payment of invoice ${inv.number} was received: ${tenant.name}'s ${plan} plan is active.\n\nYour subscription: ${appUrl("/app/billing")}`,
          });
        }
      }
    }
    return true;
  }

  const sub = event.data.subscription;
  const tenant = await tenantForSubscription(sub?.id);
  if (!tenant) return true;
  if (event.type === "subscription.past_due") {
    await db.update(tenants).set({ billingStatus: "past_due" }).where(eq(tenants.id, tenant.id));
  } else if (event.type === "subscription.canceled") {
    await db
      .update(tenants)
      .set({ plan: "free", pendingPlan: null, billingStatus: "canceled", nafaSubscriptionId: null, nafaSubscriptionExternalId: null })
      .where(eq(tenants.id, tenant.id));
  }
  return true;
}

// ─── Tâches planifiées ─────────────────────────────────────────────────────

const DAY = 24 * 3600_000;

/** Rappel 3 jours avant la fin de l'essai, puis bascule en Gratuit à l'échéance. */
export async function processTrials(now = new Date()) {
  const db = getDb();
  let reminded = 0;
  let expired = 0;

  const soon = await db
    .select()
    .from(tenants)
    .where(
      and(
        eq(tenants.plan, "trial"),
        isNull(tenants.trialReminderSentAt),
        isNotNull(tenants.trialEndsAt),
        lte(tenants.trialEndsAt, new Date(now.getTime() + 3 * DAY)),
      ),
    );
  for (const t of soon) {
    if (t.trialEndsAt! <= now) continue;
    for (const a of await adminEmails(t.id)) {
      await sendMail({
        to: a.email,
        subject: t.locale === "fr" ? "Votre essai Demè se termine dans 3 jours" : "Your Demè trial ends in 3 days",
        text:
          t.locale === "fr"
            ? `Bonjour ${a.name},\n\nL'essai de ${t.name} se termine bientôt. Choisissez une offre pour garder les délais de service (SLA), les rapports et tous vos agents. Paiement par Wave ou Orange Money.\n\n${appUrl("/app/billing")}`
            : `Hello ${a.name},\n\n${t.name}'s trial ends soon. Choose a plan to keep service levels, reports and all your agents. Pay with Wave or Orange Money.\n\n${appUrl("/app/billing")}`,
      });
    }
    await db.update(tenants).set({ trialReminderSentAt: now }).where(eq(tenants.id, t.id));
    reminded++;
  }

  const ended = await db
    .select()
    .from(tenants)
    .where(and(eq(tenants.plan, "trial"), isNotNull(tenants.trialEndsAt), lte(tenants.trialEndsAt, now)));
  for (const t of ended) {
    // Rien n'est supprimé : la structure passe en Gratuit et garde ses données.
    await db.update(tenants).set({ plan: "free" }).where(eq(tenants.id, t.id));
    for (const a of await adminEmails(t.id)) {
      await sendMail({
        to: a.email,
        subject: t.locale === "fr" ? "Votre essai Demè est terminé" : "Your Demè trial has ended",
        text:
          t.locale === "fr"
            ? `Bonjour ${a.name},\n\n${t.name} passe à l'offre Gratuit (2 agents, sans SLA ni rapports). Vos tickets et votre historique sont conservés. Pour tout retrouver : ${appUrl("/app/billing")}`
            : `Hello ${a.name},\n\n${t.name} has moved to the Free plan (2 agents, no SLA or reports). Your tickets and history are kept. To get everything back: ${appUrl("/app/billing")}`,
      });
    }
    expired++;
  }
  return { reminded, expired };
}

/** Envoie à Nafa Billing le nombre d'agents de chaque abonnement actif (paquets d'agents supplémentaires). */
export async function syncAgentUsage(now = new Date()) {
  if (!nafaConfigured()) return 0;
  const active = await getDb()
    .select({ id: tenants.id, sub: tenants.nafaSubscriptionExternalId })
    .from(tenants)
    .where(and(isNotNull(tenants.nafaSubscriptionExternalId), or(eq(tenants.billingStatus, "active"), eq(tenants.billingStatus, "past_due"))));
  let sent = 0;
  for (const t of active) {
    try {
      await reportAgents(t.sub!, await staffCount(t.id), now);
      sent++;
    } catch (err) {
      console.error("Usage Nafa", t.id, err);
    }
  }
  return sent;
}
