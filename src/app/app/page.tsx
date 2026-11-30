import { IncidentBanner } from "@/components/incident-banner";
import Link from "next/link";
import { TicketTable } from "@/components/ticket-table";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";
import { formatTicketNumber } from "@/server/tickets/rules";
import { listTickets, myPendingApprovals, ticketStats } from "@/server/tickets/service";
import { trialDaysLeft } from "@/server/tenants";

export default async function DashboardPage() {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  const staff = isStaff(me.role);

  const [stats, top, approvals] = await Promise.all([
    ticketStats(actor),
    listTickets(actor, { scope: "open" }),
    myPendingApprovals(actor),
  ]);
  const daysLeft = trialDaysLeft(me.tenant.trialEndsAt);

  const cards = staff
    ? [
        { label: t.app.stats.open, value: stats.open, href: "/app/tickets?scope=open", alert: false },
        { label: t.app.stats.unassigned, value: stats.unassigned, href: "/app/tickets?scope=unassigned", alert: false },
        { label: t.app.stats.mine, value: stats.mine, href: "/app/tickets?scope=mine", alert: false },
        { label: t.app.stats.critical, value: stats.critical, href: "/app/tickets?scope=open", alert: stats.critical > 0 },
        { label: t.app.stats.breached, value: stats.breached, href: "/app/tickets?scope=breached", alert: stats.breached > 0 },
      ]
    : [{ label: t.app.stats.myOpen, value: stats.open, href: "/app/tickets", alert: false }];

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <IncidentBanner actor={{ userId: me.id, tenantId: me.tenant.id, role: me.role }} plan={me.tenant.plan} t={t} />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{format(t.app.welcome, { name: me.name })}</h1>
        {me.tenant.plan === "trial" ? (
          <span className="rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800">
            {daysLeft > 0 ? format(t.app.trialLeft, { days: daysLeft }) : t.app.trialOver}
          </span>
        ) : null}
      </div>

      <dl className="mt-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map((c) => (
          <Link
            key={c.label}
            href={c.href}
            className={`rounded-xl border bg-white p-4 hover:border-teal-600 ${c.alert ? "border-red-300" : "border-slate-200"}`}
          >
            <dt className="text-sm text-slate-500">{c.label}</dt>
            <dd className={`mt-1 text-3xl font-semibold ${c.alert ? "text-red-700" : ""}`}>{c.value}</dd>
          </Link>
        ))}
      </dl>

      {approvals.length ? (
        <section className="mt-8 rounded-xl border border-purple-200 bg-purple-50 p-5" data-testid="my-approvals">
          <h2 className="font-semibold text-purple-900">
            {t.tickets.itil.myApprovals} ({approvals.length})
          </h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {approvals.map((a) => (
              <li key={a.id}>
                <Link href={`/app/tickets/${a.number}`} className="text-purple-900 underline">
                  {formatTicketNumber(a.number)} {a.title}
                </Link>{" "}
                <span className="text-purple-700">· {t.tickets.types[a.type]}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-10">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">{t.app.recent}</h2>
          <Link href="/app/tickets" className="text-sm font-medium text-teal-800 hover:underline">
            {t.app.seeAll}
          </Link>
        </div>
        <TicketTable rows={top.slice(0, 8)} t={t} locale={locale} timeZone={me.tenant.timezone} staff={staff} />
      </section>
    </main>
  );
}
