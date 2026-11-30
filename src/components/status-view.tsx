import Link from "next/link";
import type { ServiceStatus } from "@/db/schema";
import { format, type Messages } from "@/i18n/messages";
import type { statusForMembers } from "@/server/status-page";
import { formatDate } from "./ui";

type Data = Awaited<ReturnType<typeof statusForMembers>>;

export const STATUS_TONE: Record<ServiceStatus, { dot: string; banner: string; text: string }> = {
  operational: { dot: "bg-emerald-500", banner: "bg-emerald-600 text-white", text: "text-emerald-800" },
  maintenance: { dot: "bg-sky-500", banner: "bg-sky-600 text-white", text: "text-sky-800" },
  degraded: { dot: "bg-amber-400", banner: "bg-amber-400 text-amber-950", text: "text-amber-800" },
  partial_outage: { dot: "bg-orange-500", banner: "bg-orange-500 text-white", text: "text-orange-800" },
  major_outage: { dot: "bg-red-600", banner: "bg-red-600 text-white", text: "text-red-700" },
};

/** Affichage commun à la page d'état interne et à la page publique (l'état est toujours écrit, pas seulement coloré). */
export function StatusView({ data, t, locale, timeZone }: { data: Data; t: Messages; locale: string; timeZone: string }) {
  const st = t.status;
  const date = (d: Date) => formatDate(d, locale, timeZone);
  const Incident = ({ i }: { i: Data["active"][number] }) => (
    <li className="rounded-xl border border-slate-200 bg-white p-4" data-testid="status-incident">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_TONE[i.effect].dot}`} aria-hidden="true" />
        <h3 className="font-semibold">{i.title}</h3>
        <span className={`text-sm font-medium ${STATUS_TONE[i.effect].text}`}>{st.statuses[i.effect]}</span>
        {"ticketNumber" in i && i.ticketNumber ? (
          <Link href={`/app/tickets/${i.ticketNumber}`} className="text-sm text-teal-800 hover:underline">
            {format(st.linkedTicket, { number: i.ticketNumber })}
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-slate-500">
        {format(st.affects, { list: i.services.join(", ") })} ·{" "}
        {i.resolvedAt ? format(st.resolvedAt, { date: date(i.resolvedAt) }) : format(st.since, { date: date(i.createdAt) })}
      </p>
      <ol className="mt-3 flex flex-col gap-2 border-l-2 border-slate-100 pl-3 text-sm">
        {i.updates.map((u, k) => (
          <li key={k}>
            <span className="font-medium">{st.states[u.state]}</span> <span className="text-xs text-slate-500">{date(u.createdAt)}</span>
            <p className="whitespace-pre-wrap text-slate-700">{u.message}</p>
          </li>
        ))}
      </ol>
    </li>
  );

  return (
    <>
      <p className={`mt-6 rounded-xl px-5 py-4 text-lg font-semibold ${STATUS_TONE[data.overall].banner}`} data-testid="status-overall">
        {st.overall[data.overall]}
      </p>

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{st.services}</h2>
        {data.services.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">{st.noServices}</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {data.services.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3 px-4 py-3" data-testid="status-service">
                <span>
                  <span className="font-medium">{s.name}</span>
                  {s.description ? <span className="block text-xs text-slate-500">{s.description}</span> : null}
                </span>
                <span className={`flex items-center gap-2 text-sm font-medium ${STATUS_TONE[s.status].text}`}>
                  <span className={`inline-block h-2.5 w-2.5 rounded-full ${STATUS_TONE[s.status].dot}`} aria-hidden="true" />
                  {st.statuses[s.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {data.active.length ? (
        <section className="mt-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{st.active}</h2>
          <ul className="flex flex-col gap-3">
            {data.active.map((i) => (
              <Incident key={i.id} i={i} />
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{st.recent}</h2>
        {data.recent.length === 0 ? (
          <p className="text-sm text-slate-500">{st.noRecent}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {data.recent.map((i) => (
              <Incident key={i.id} i={i} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
