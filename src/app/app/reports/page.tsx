import Link from "next/link";
import { redirect } from "next/navigation";
import { GroupedColumns, HorizontalBars, SERIES_COLORS } from "@/components/charts";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { getReport, PERIODS, type Period } from "@/server/reports";
import { satisfactionStats } from "@/server/satisfaction";
import { features } from "@/server/billing/plans";
import { isStaff } from "@/server/tickets/rules";

export default async function ReportsPage(props: PageProps<"/app/reports">) {
  const me = await requireUser();
  if (!isStaff(me.role) || !features(me.tenant.plan).reports) redirect(me.role === "admin" ? "/app/billing" : "/app");
  const { locale, t } = await getMessages();
  const r = t.reports;
  const sp = await props.searchParams;
  const d = Number(Array.isArray(sp.days) ? sp.days[0] : sp.days);
  const days: Period = (PERIODS as readonly number[]).includes(d) ? (d as Period) : 30;
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  const now = new Date();
  const [report, csat] = await Promise.all([
    getReport(actor, days),
    features(me.tenant.plan).csat ? satisfactionStats(actor, new Date(now.getTime() - days * 86_400_000), now) : null,
  ]);
  const c = r.csat;

  const dayLabel = (iso: string) =>
    new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
      new Date(`${iso}T00:00:00Z`),
    );
  const points = report.series.map((p) => ({
    label: dayLabel(p.bucket),
    title: `${dayLabel(p.bucket)} — ${r.created} : ${p.created} · ${r.resolved} : ${p.resolved}`,
    values: [p.created, p.resolved],
  }));
  const rate = (x: { rate: number | null; total: number }) => (x.rate === null ? "—" : `${x.rate.toLocaleString(locale)} %`);

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{r.title}</h1>
        <div className="ml-auto flex items-center gap-2">
          {PERIODS.map((p) => (
            <Link
              key={p}
              href={`/app/reports?days=${p}`}
              aria-current={p === days ? "page" : undefined}
              className={`rounded-full px-3 py-1 text-sm font-medium ${
                p === days ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-teal-800"
              }`}
            >
              {r.periods[p]}
            </Link>
          ))}
          <a
            href={`/app/reports/export?days=${days}`}
            className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50"
          >
            ⬇ {r.export}
          </a>
        </div>
      </div>

      <dl className="mt-6 grid gap-4 sm:grid-cols-5">
        <Tile label={r.created} value={report.totals.created} />
        <Tile label={r.resolved} value={report.totals.resolved} />
        <Tile label={r.open} value={report.totals.open} />
        <Tile
          label={r.slaResponse}
          value={rate(report.sla.response)}
          hint={report.sla.response.total ? format(r.slaBase, { n: report.sla.response.total }) : r.noData}
        />
        <Tile
          label={r.slaResolution}
          value={rate(report.sla.resolution)}
          hint={report.sla.resolution.total ? format(r.slaBase, { n: report.sla.resolution.total }) : r.noData}
        />
      </dl>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="volume-chart">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">
            {r.volume} <span className="text-sm font-normal text-slate-500">{report.bucket === "week" ? r.perWeek : r.perDay}</span>
          </h2>
          <ul className="flex gap-4 text-sm text-slate-700">
            {[r.created, r.resolved].map((label, i) => (
              <li key={label} className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: SERIES_COLORS[i] }} />
                {label}
              </li>
            ))}
          </ul>
        </div>
        <div className="mt-3">
          <GroupedColumns points={points} series={[r.created, r.resolved]} />
        </div>
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-slate-500">{r.table}</summary>
          <table className="mt-2 text-left">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="pr-6">{r.tableBucket}</th>
                <th className="pr-6">{r.created}</th>
                <th>{r.resolved}</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {report.series.map((p) => (
                <tr key={p.bucket}>
                  <td className="pr-6">{dayLabel(p.bucket)}</td>
                  <td className="pr-6">{p.created}</td>
                  <td>{p.resolved}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">{r.mttr}</h2>
          {report.mttr.length === 0 ? (
            <p className="text-sm text-slate-500">{r.noData}</p>
          ) : (
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-1">{t.tickets.columns.priority}</th>
                  <th className="py-1 text-right">{r.mttrResolved}</th>
                  <th className="py-1 text-right">{r.mttrResponse}</th>
                  <th className="py-1 text-right">{r.mttrResolution}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 tabular-nums">
                {report.mttr.map((m) => (
                  <tr key={m.priority}>
                    <td className="py-1.5">{t.tickets.priorities[m.priority]}</td>
                    <td className="py-1.5 text-right">{m.resolved}</td>
                    <td className="py-1.5 text-right">{m.avgResponseHours === null ? "—" : format(r.hours, { n: m.avgResponseHours.toLocaleString(locale) })}</td>
                    <td className="py-1.5 text-right">{m.avgResolutionHours === null ? "—" : format(r.hours, { n: m.avgResolutionHours.toLocaleString(locale) })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">{r.backlog}</h2>
          {report.backlog.length === 0 ? (
            <p className="text-sm text-slate-500">{r.noData}</p>
          ) : (
            <HorizontalBars rows={report.backlog.map((b) => ({ label: b.name ?? r.unassigned, value: b.n }))} />
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">{r.byCategory}</h2>
          {report.byCategory.length === 0 ? (
            <p className="text-sm text-slate-500">{r.noData}</p>
          ) : (
            <HorizontalBars rows={report.byCategory.map((c) => ({ label: c.name ?? r.noCategory, value: c.n }))} />
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">{r.byChannel}</h2>
          {report.byChannel.length === 0 ? (
            <p className="text-sm text-slate-500">{r.noData}</p>
          ) : (
            <HorizontalBars rows={report.byChannel.map((c) => ({ label: t.tickets.channels[c.channel], value: c.n }))} />
          )}
        </section>
      </div>
      {csat ? (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="csat-report">
          <h2 className="font-semibold">{c.title}</h2>
          {csat.answered === 0 ? (
            <p className="mt-2 text-sm text-slate-500">{c.none}</p>
          ) : (
            <>
              <dl className="mt-4 grid gap-4 sm:grid-cols-3">
                <Tile label={c.score} value={`${csat.csat} %`} hint={format(c.base, { n: csat.answered, sent: csat.sent })} />
                <Tile label={c.average} value={`${(csat.average ?? 0).toLocaleString(locale)} / 5`} />
                <Tile label={c.responseRate} value={csat.responseRate === null ? "—" : `${csat.responseRate} %`} />
              </dl>
              <div className="mt-6 grid gap-6 lg:grid-cols-2">
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-slate-700">{c.distribution}</h3>
                  <HorizontalBars rows={[5, 4, 3, 2, 1].map((n) => ({ label: format(c.stars, { n }), value: csat.distribution[n - 1] }))} />
                </div>
                <div>
                  <h3 className="mb-3 text-sm font-semibold text-slate-700">{c.byAgent}</h3>
                  <table className="w-full text-left text-sm">
                    <thead className="text-xs uppercase tracking-wide text-slate-500">
                      <tr>
                        <th className="py-1">{c.agent}</th>
                        <th className="py-1 text-right">{c.answers}</th>
                        <th className="py-1 text-right">CSAT</th>
                        <th className="py-1 text-right">{c.average}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 tabular-nums">
                      {csat.byAgent.map((a) => (
                        <tr key={a.name ?? "-"}>
                          <td className="py-1.5">{a.name ?? c.unassigned}</td>
                          <td className="py-1.5 text-right">{a.answered}</td>
                          <td className="py-1.5 text-right">{a.csat === null ? "—" : `${a.csat} %`}</td>
                          <td className="py-1.5 text-right">{a.average === null ? "—" : a.average.toLocaleString(locale)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              {csat.comments.length ? (
                <>
                  <h3 className="mb-2 mt-6 text-sm font-semibold text-slate-700">{c.comments}</h3>
                  <ul className="flex flex-col gap-2 text-sm">
                    {csat.comments.map((x) => (
                      <li key={`${x.number}-${x.answeredAt?.toISOString()}`} className="rounded-lg bg-slate-50 px-3 py-2">
                        <span className="font-medium tabular-nums">{x.rating}/5</span> · <q className="italic">{x.comment}</q>{" "}
                        <Link href={`/app/tickets/${x.number}`} className="text-teal-800 hover:underline">
                          #{x.number}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </main>
  );
}

function Tile({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      {hint ? <dd className="mt-0.5 text-xs text-slate-500">{hint}</dd> : null}
    </div>
  );
}
