import Link from "next/link";
import type { Messages } from "@/i18n/messages";
import { formatTicketNumber } from "@/server/tickets/rules";
import type { listTickets } from "@/server/tickets/service";
import { formatDate, PriorityBadge, SlaBadge, StatusBadge } from "./ui";

type Row = Awaited<ReturnType<typeof listTickets>>[number];

export function TicketTable({
  rows,
  t,
  locale,
  timeZone,
  staff,
}: {
  rows: Row[];
  t: Messages;
  locale: string;
  timeZone: string;
  staff: boolean;
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
        {t.tickets.empty}
      </p>
    );
  }
  const c = t.tickets.columns;
  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-3 py-2">{c.number}</th>
            <th className="px-3 py-2">{c.title}</th>
            <th className="px-3 py-2">{c.priority}</th>
            <th className="px-3 py-2">{c.status}</th>
            {staff ? <th className="px-3 py-2">{c.sla}</th> : null}
            {staff ? <th className="hidden px-3 py-2 md:table-cell">{c.requester}</th> : null}
            <th className="hidden px-3 py-2 md:table-cell">{c.assignee}</th>
            <th className="hidden px-3 py-2 lg:table-cell">{c.updated}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              <td className="px-3 py-2 font-mono text-slate-500">{formatTicketNumber(r.number)}</td>
              <td className="px-3 py-2">
                <Link href={`/app/tickets/${r.number}`} className="font-medium text-slate-900 hover:text-teal-800">
                  {r.title}
                </Link>
                <div className="text-xs text-slate-500">
                  {t.tickets.types[r.type]}
                  {r.categoryName ? ` · ${r.categoryName}` : ""}
                </div>
              </td>
              <td className="px-3 py-2">
                <PriorityBadge priority={r.priority} label={t.tickets.priorities[r.priority]} />
              </td>
              <td className="px-3 py-2">
                <StatusBadge status={r.status} label={t.tickets.statuses[r.status]} />
              </td>
              {staff ? (
                <td className="px-3 py-2">
                  <SlaBadge ticket={r} labels={t.tickets.sla} />
                </td>
              ) : null}
              {staff ? <td className="hidden px-3 py-2 md:table-cell">{r.requesterName}</td> : null}
              <td className="hidden px-3 py-2 text-slate-600 md:table-cell">
                {r.assigneeName ?? t.tickets.fields.unassigned}
              </td>
              <td className="hidden px-3 py-2 text-slate-500 lg:table-cell">
                {formatDate(r.updatedAt, locale, timeZone)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
