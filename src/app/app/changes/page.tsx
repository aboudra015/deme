import Link from "next/link";
import { redirect } from "next/navigation";
import { formatDate, StatusBadge } from "@/components/ui";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { formatTicketNumber, isStaff } from "@/server/tickets/rules";
import { changeCalendar } from "@/server/tickets/service";

export default async function ChangesPage() {
  const me = await requireUser();
  if (!isStaff(me.role) || !features(me.tenant.plan).itil) redirect(me.role === "admin" ? "/app/billing" : "/app");
  const { locale, t } = await getMessages();
  const it = t.tickets.itil;
  const tz = me.tenant.timezone;
  const now = new Date();
  const rows = await changeCalendar(
    { userId: me.id, tenantId: me.tenant.id, role: me.role },
    new Date(now.getTime() - 24 * 3600_000),
    new Date(now.getTime() + 30 * 24 * 3600_000),
  );
  const day = (d: Date) => new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { dateStyle: "full", timeZone: tz }).format(d);
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    const k = day(r.plannedStart!);
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const riskTone = { low: "text-slate-600", medium: "text-amber-700", high: "font-semibold text-red-700" } as const;

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{it.calendar}</h1>
        <div className="flex gap-2">
          <Link href="/app/tickets/new?type=change" className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">
            + {it.newChange}
          </Link>
          <Link href="/app/tickets/new?type=problem" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50">
            + {it.newProblem}
          </Link>
        </div>
      </div>
      <p className="mt-1 text-slate-600">{it.calendarLead}</p>
      {rows.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">{it.noChanges}</p>
      ) : (
        [...groups.entries()].map(([label, items]) => (
          <section key={label} className="mt-6">
            <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{label}</h2>
            <ul className="flex flex-col gap-2">
              {items.map((r) => (
                <li
                  key={r.id}
                  data-testid="change-row"
                  className={`rounded-xl border bg-white p-4 ${r.conflictsWith.length ? "border-amber-300" : "border-slate-200"}`}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/app/tickets/${r.number}`} className="font-semibold text-slate-900 hover:text-teal-800">
                      {formatTicketNumber(r.number)} {r.title}
                    </Link>
                    <StatusBadge status={r.status} label={t.tickets.statuses[r.status]} />
                  </div>
                  <p className="mt-1 text-sm text-slate-600">
                    {formatDate(r.plannedStart!, locale, tz)} → {formatDate(r.plannedEnd!, locale, tz)}
                    {r.changeType ? ` · ${it.changeTypes[r.changeType]}` : ""}
                    {r.risk ? (
                      <>
                        {" · "}
                        <span className={riskTone[r.risk]}>
                          {it.risk} {it.risks[r.risk].toLowerCase()}
                        </span>
                      </>
                    ) : null}
                    {r.assigneeName ? ` · ${r.assigneeName}` : ""}
                  </p>
                  {r.conflictsWith.length ? (
                    <p className="mt-1 text-sm font-medium text-amber-800">
                      ⚠ {r.conflictsWith.map((n) => format(it.conflict, { n })).join(", ")}
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </main>
  );
}
