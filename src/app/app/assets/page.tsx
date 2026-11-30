import Link from "next/link";
import { inputClass } from "@/components/ui";
import { ASSET_STATUSES, ASSET_TYPES } from "@/db/schema";
import { getMessages } from "@/i18n/server";
import { assetStats, listAssets } from "@/server/assets";
import { AssetStatusBadge, WarrantyBadge } from "./asset-ui";
import { requireAssetsAccess } from "./guard";

export default async function AssetsPage(props: PageProps<"/app/assets">) {
  const { actor } = await requireAssetsAccess();
  const { t } = await getMessages();
  const a = t.assets;
  const sp = await props.searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const filters = { q: one("q"), type: one("type"), status: one("status"), warranty: one("warranty") === "1" };
  const [rows, stats] = await Promise.all([listAssets(actor, filters), assetStats(actor)]);

  const statCards = [
    { label: a.stats.total, value: stats.total, href: "/app/assets" },
    { label: a.stats.inStock, value: stats.inStock, href: "/app/assets?status=in_stock" },
    { label: a.stats.maintenance, value: stats.maintenance, href: "/app/assets?status=maintenance" },
    { label: a.stats.warranty, value: stats.warranty, href: "/app/assets?warranty=1" },
  ];

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{a.title}</h1>
        <div className="flex gap-2">
          <Link href="/app/assets/new" className="rounded-lg bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-teal-800">
            + {a.newAsset}
          </Link>
          <Link href="/app/assets/import" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50">
            {a.import}
          </Link>
        </div>
      </div>
      <p className="mt-1 text-slate-600">{a.lead}</p>

      <ul className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {statCards.map((c) => (
          <li key={c.label}>
            <Link href={c.href} className="block rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-600">
              <span className="block text-2xl font-bold text-slate-900">{c.value}</span>
              <span className="text-sm text-slate-600">{c.label}</span>
            </Link>
          </li>
        ))}
      </ul>

      <form className="mt-6 grid items-center gap-2 lg:grid-cols-[1fr_12rem_16rem_auto_auto]" role="search">
        <input name="q" defaultValue={filters.q} placeholder={a.search} aria-label={a.search} className={inputClass} />
        <select name="type" defaultValue={filters.type} aria-label={a.fields.type} className={inputClass}>
          <option value="">{a.allTypes}</option>
          {ASSET_TYPES.map((x) => (
            <option key={x} value={x}>
              {a.types[x]}
            </option>
          ))}
        </select>
        <select name="status" defaultValue={filters.status} aria-label={a.fields.status} className={inputClass}>
          <option value="">{a.activeStatuses}</option>
          {ASSET_STATUSES.map((x) => (
            <option key={x} value={x}>
              {a.statuses[x]}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 px-1 text-sm text-slate-700">
          <input type="checkbox" name="warranty" value="1" defaultChecked={filters.warranty} />
          {a.warrantyFilter}
        </label>
        <button className="rounded-lg bg-slate-800 px-4 py-2 font-semibold text-white hover:bg-slate-900">{a.filter}</button>
      </form>

      {rows.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">{a.empty}</p>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm" data-testid="asset-table">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-2 font-medium">{a.fields.tag}</th>
                <th className="px-4 py-2 font-medium">{a.fields.name}</th>
                <th className="px-4 py-2 font-medium">{a.fields.type}</th>
                <th className="px-4 py-2 font-medium">{a.fields.status}</th>
                <th className="px-4 py-2 font-medium">{a.fields.assignedTo}</th>
                <th className="px-4 py-2 font-medium">{a.fields.location}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-slate-600">{r.tag ?? "—"}</td>
                  <td className="px-4 py-2">
                    <Link href={`/app/assets/${r.id}`} className="font-medium text-slate-900 hover:text-teal-800">
                      {r.name}
                    </Link>
                    <span className="block text-xs text-slate-500">
                      {[r.manufacturer, r.model].filter(Boolean).join(" ")} <WarrantyBadge end={r.warrantyEnd} t={t} />
                    </span>
                  </td>
                  <td className="px-4 py-2 text-slate-700">{a.types[r.type]}</td>
                  <td className="px-4 py-2">
                    <AssetStatusBadge status={r.status} t={t} />
                  </td>
                  <td className="px-4 py-2 text-slate-700">{r.assignedName ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-700">{r.location ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
