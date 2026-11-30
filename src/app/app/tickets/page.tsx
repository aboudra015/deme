import Link from "next/link";
import { TicketTable } from "@/components/ticket-table";
import { inputClass } from "@/components/ui";
import { TICKET_TYPES, type TicketType } from "@/db/schema";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";
import { listTickets, type TicketScope } from "@/server/tickets/service";

const SCOPES: TicketScope[] = ["open", "mine", "unassigned", "breached", "all"];

export default async function TicketsPage(props: PageProps<"/app/tickets">) {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const sp = await props.searchParams;
  const staff = isStaff(me.role);

  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const scopeParam = one(sp.scope) as TicketScope;
  const scope: TicketScope = SCOPES.includes(scopeParam) ? scopeParam : "open";
  const typeParam = one(sp.type);
  const type = (TICKET_TYPES as readonly string[]).includes(typeParam) ? (typeParam as TicketType) : undefined;
  const q = one(sp.q).slice(0, 100);

  const rows = await listTickets(
    { userId: me.id, tenantId: me.tenant.id, role: me.role },
    { scope: staff ? scope : scope === "all" ? "all" : "open", type, search: q },
  );

  const visibleScopes: TicketScope[] = staff ? SCOPES : ["open", "all"];
  const href = (s: TicketScope) => {
    const p = new URLSearchParams({ scope: s });
    if (type) p.set("type", type);
    if (q) p.set("q", q);
    return `/app/tickets?${p}`;
  };

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{staff ? t.tickets.title : t.tickets.myRequests}</h1>

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {visibleScopes.map((s) => (
          <Link
            key={s}
            href={href(s)}
            aria-current={s === scope ? "page" : undefined}
            className={`rounded-full px-3 py-1 text-sm font-medium ${
              s === scope ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-teal-800"
            }`}
          >
            {t.tickets.scopes[s]}
          </Link>
        ))}
        <form className="ml-auto flex gap-2" action="/app/tickets">
          <input type="hidden" name="scope" value={scope} />
          <select name="type" defaultValue={type ?? ""} className={`${inputClass} w-auto py-1.5 text-sm`}>
            <option value="">{t.tickets.allTypes}</option>
            {TICKET_TYPES.map((ty) => (
              <option key={ty} value={ty}>
                {t.tickets.types[ty]}
              </option>
            ))}
          </select>
          <input
            name="q"
            defaultValue={q}
            placeholder={t.tickets.searchPlaceholder}
            className={`${inputClass} w-48 py-1.5 text-sm`}
          />
          <button className="rounded-lg bg-white px-3 py-1.5 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50">
            {t.tickets.filter}
          </button>
        </form>
      </div>

      <div className="mt-5">
        <TicketTable rows={rows} t={t} locale={locale} timeZone={me.tenant.timezone} staff={staff} />
      </div>
    </main>
  );
}
