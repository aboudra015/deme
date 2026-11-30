import Link from "next/link";
import { redirect } from "next/navigation";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { listServiceItems } from "@/server/catalog";

export default async function CatalogPage() {
  const me = await requireUser();
  if (!features(me.tenant.plan).catalog) redirect(me.role === "admin" ? "/app/billing" : "/app");
  const { t } = await getMessages();
  const c = t.tickets.catalog;
  const items = await listServiceItems({ userId: me.id, tenantId: me.tenant.id, role: me.role });

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{c.title}</h1>
        {me.role === "admin" ? (
          <Link href="/app/catalog/manage" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50">
            {c.manage}
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-slate-600">{c.lead}</p>
      {items.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">{c.empty}</p>
      ) : (
        <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((i) => (
            <li key={i.id}>
              <Link href={`/app/catalog/${i.id}`} className="flex h-full flex-col rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-600">
                <span className="font-semibold text-slate-900">{i.name}</span>
                <span className="mt-1 flex-1 text-sm text-slate-600">{i.description}</span>
                <span className="mt-3 text-xs text-slate-500">
                  {i.categoryName ?? ""}
                  {i.requiresApproval ? ` · ${c.needsApproval}` : ""}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
