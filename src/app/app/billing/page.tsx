import { isSovereign } from "@/server/edition";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { formatDate } from "@/components/ui";
import type { Plan } from "@/db/schema";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { EXTRA_PACK, formatFcfa, PLAN_CATALOG } from "@/server/billing/plans";
import { getBillingOverview } from "@/server/billing/service";
import { choosePlanAction, switchToFreeAction } from "./actions";

const SHOWN: Plan[] = ["free", "essentiel", "pro", "souverain"];

export default async function BillingPage() {
  const me = await requireUser();
  // Souverain : pas d'abonnement (offre acquise) ; la page n'a pas lieu d'être.
  if (me.role !== "admin" || isSovereign()) redirect("/app");
  const { locale, t } = await getMessages();
  const b = t.billing;
  const { tenant, staff, invoices, onlinePayment } = await getBillingOverview({
    userId: me.id,
    tenantId: me.tenant.id,
    role: me.role,
  });
  const tz = tenant.timezone;
  const openInvoice = invoices.find((i) => i.status === "finalized" && i.paymentUrl);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{b.title}</h1>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <p className="text-sm text-slate-500">{b.current}</p>
        <p className="mt-1 text-xl font-semibold" data-testid="current-plan">
          {t.app.plans[tenant.plan]}
        </p>
        <div className="mt-2 flex flex-col gap-1 text-sm text-slate-600">
          {tenant.plan === "trial" && tenant.trialEndsAt ? (
            <span>{format(b.trialEnds, { date: formatDate(tenant.trialEndsAt, locale, tz) })}</span>
          ) : null}
          {tenant.paidUntil && tenant.billingStatus === "active" ? (
            <span>{format(b.paidUntil, { date: formatDate(tenant.paidUntil, locale, tz) })}</span>
          ) : null}
          <span>{format(b.agents, { n: staff })}</span>
        </div>
        {tenant.pendingPlan ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900" data-testid="pending">
            {format(b.pending, { plan: t.app.plans[tenant.pendingPlan] })}
            {openInvoice ? (
              <a href={openInvoice.paymentUrl!} className="rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800">
                {b.payNow}
              </a>
            ) : null}
          </div>
        ) : null}
        {tenant.billingStatus === "past_due" ? (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            {b.pastDue}
            {openInvoice ? (
              <a href={openInvoice.paymentUrl!} className="rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white">
                {b.payNow}
              </a>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="mt-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {SHOWN.map((p) => {
          const info = PLAN_CATALOG[p];
          const isCurrent = tenant.plan === p;
          const payable = p === "essentiel" || p === "pro";
          return (
            <div
              key={p}
              data-testid={`plan-${p}`}
              className={`flex flex-col rounded-xl border bg-white p-5 ${isCurrent ? "border-teal-600 ring-1 ring-teal-600" : "border-slate-200"}`}
            >
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">{t.app.plans[p]}</h2>
                {isCurrent ? <span className="rounded bg-teal-50 px-1.5 py-0.5 text-xs font-medium text-teal-800">{b.currentBadge}</span> : null}
              </div>
              <p className="mt-3 text-2xl font-bold">
                {info.monthlyPrice === null ? b.onQuote : formatFcfa(info.monthlyPrice, locale)}
                {info.monthlyPrice ? <span className="text-sm font-normal text-slate-500"> {b.perMonth}</span> : null}
              </p>
              <p className="mt-1 text-sm text-slate-600">
                {info.includedAgents === null ? b.unlimited : format(b.included, { n: info.includedAgents })}
              </p>
              {payable ? (
                <p className="text-xs text-slate-500">{format(b.extraPack, { price: formatFcfa(EXTRA_PACK.price, locale) })}</p>
              ) : null}
              <ul className="mt-4 flex-1 list-disc pl-5 text-sm text-slate-700">
                {b.features[p as keyof typeof b.features].map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <div className="mt-4">
                {payable && !isCurrent ? (
                  onlinePayment ? (
                    <ActionForm
                      action={choosePlanAction}
                      errors={b.errors}
                      submitLabel={b.choose}
                      className="flex flex-col gap-2"
                      submitClassName="w-full rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
                    >
                      <input type="hidden" name="plan" value={p} />
                    </ActionForm>
                  ) : (
                    <p className="text-xs text-slate-500">{b.offline}</p>
                  )
                ) : null}
                {p === "free" && !isCurrent && tenant.plan !== "trial" ? (
                  <ActionForm
                    action={switchToFreeAction}
                    errors={b.errors}
                    submitLabel={b.goFree}
                    className="flex flex-col gap-2"
                    submitClassName="w-full rounded-lg px-4 py-2 text-sm font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
                  >
                    <span />
                  </ActionForm>
                ) : null}
                {p === "souverain" ? (
                  <a href="mailto:contact@deme.africa" className="block rounded-lg px-4 py-2 text-center text-sm font-medium text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50">
                    {b.contact}
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}
      </section>
      <p className="mt-3 text-sm text-slate-500">{b.payHint}</p>

      <section className="mt-8 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 font-semibold">{b.invoices}</h2>
        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">{b.noInvoices}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <tbody className="divide-y divide-slate-100">
              {invoices.map((i) => (
                <tr key={i.id}>
                  <td className="py-2 font-mono">{i.number}</td>
                  <td className="py-2 text-slate-600">{i.issuedAt ? formatDate(i.issuedAt, locale, tz) : ""}</td>
                  <td className="py-2 text-right tabular-nums">{formatFcfa(i.total, locale)}</td>
                  <td className="py-2 text-right">
                    {b.invoiceStatus[i.status as keyof typeof b.invoiceStatus] ?? i.status}
                    {i.status === "finalized" && i.paymentUrl ? (
                      <a href={i.paymentUrl} className="ml-3 font-semibold text-teal-800 underline">
                        {b.pay}
                      </a>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}
