import Link from "next/link";
import { redirect } from "next/navigation";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { listServiceItems } from "@/server/catalog";
import { listMembers, listTeamsAndCategories } from "@/server/tickets/service";
import { ServiceItemForm } from "./item-form";

export default async function ManageCatalogPage() {
  const me = await requireUser();
  if (me.role !== "admin" || !features(me.tenant.plan).catalog) redirect("/app");
  const { t } = await getMessages();
  const c = t.tickets.catalog;
  const [items, refs, members] = await Promise.all([
    listServiceItems({ userId: me.id, tenantId: me.tenant.id, role: me.role }, { includeInactive: true }),
    listTeamsAndCategories(me.tenant.id),
    listMembers(me.tenant.id),
  ]);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{c.manage}</h1>
      <ul className="mt-6 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
        {items.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span>
              <span className="font-medium">{i.name}</span>
              {!i.active ? <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{c.inactive}</span> : null}
            </span>
            <Link href={`/app/catalog/manage/${i.id}`} className="font-medium text-teal-800 hover:underline">
              {c.edit}
            </Link>
          </li>
        ))}
      </ul>
      <h2 className="mb-3 mt-8 text-lg font-semibold">{c.newItem}</h2>
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <ServiceItemForm t={t} refs={refs} members={members} />
      </div>
    </main>
  );
}
