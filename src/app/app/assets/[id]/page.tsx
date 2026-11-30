import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { formatDate, inputClass, StatusBadge } from "@/components/ui";
import { RELATION_KINDS } from "@/db/schema";
import { getMessages } from "@/i18n/server";
import { AssetError, assetLabel, assetOptions, getAsset } from "@/server/assets";
import { formatTicketNumber } from "@/server/tickets/rules";
import { listMembers } from "@/server/tickets/service";
import { addRelationAction, deleteAssetAction, removeRelationAction } from "../actions";
import { AssetForm, AssetStatusBadge, WarrantyBadge } from "../asset-ui";
import { requireAssetsAccess } from "../guard";

export default async function AssetPage(props: PageProps<"/app/assets/[id]">) {
  const { me, actor } = await requireAssetsAccess();
  const { locale, t } = await getMessages();
  const a = t.assets;
  const { id } = await props.params;
  let data;
  try {
    data = await getAsset(actor, id);
  } catch (err) {
    if (err instanceof AssetError) notFound();
    throw err;
  }
  const [members, options] = await Promise.all([listMembers(me.tenant.id), assetOptions(actor)]);
  const { asset } = data;
  const relations = [
    ...data.outgoing.map((r) => ({ ...r, label: a.kinds[r.kind] })),
    ...data.incoming.map((r) => ({ ...r, label: a.reverseKinds[r.kind] })),
  ];

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <p className="text-sm">
        <Link href="/app/assets" className="text-teal-800 hover:underline">
          ← {a.title}
        </Link>
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold">{assetLabel(asset)}</h1>
        <AssetStatusBadge status={asset.status} t={t} />
        <WarrantyBadge end={asset.warrantyEnd} t={t} />
      </div>
      <p className="mt-1 text-slate-600">
        {a.types[asset.type]}
        {data.assignedName ? ` · ${a.fields.assignedTo} ${data.assignedName}` : ""}
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section className="rounded-xl border border-slate-200 bg-white p-6">
          <AssetForm t={t} asset={asset} members={members} />
        </section>

        <div className="flex flex-col gap-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5" data-testid="asset-relations">
            <h2 className="font-semibold">{a.relations}</h2>
            <p className="mt-1 text-xs text-slate-500">{a.relationsHint}</p>
            {relations.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">{a.noRelations}</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-2 text-sm">
                {relations.map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-2">
                    <span>
                      <span className="text-slate-500">{r.label} </span>
                      <Link href={`/app/assets/${r.assetId}`} className="text-teal-800 hover:underline">
                        {assetLabel(r)}
                      </Link>
                    </span>
                    <ActionForm
                      action={removeRelationAction}
                      errors={a.errors}
                      submitLabel={a.removeRelation}
                      className="shrink-0"
                      submitClassName="text-xs text-slate-500 hover:text-red-700"
                    >
                      <input type="hidden" name="id" value={asset.id} />
                      <input type="hidden" name="relationId" value={r.id} />
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            <ActionForm action={addRelationAction} errors={a.errors} submitLabel={a.addRelation} className="mt-4 flex flex-col gap-2">
              <input type="hidden" name="id" value={asset.id} />
              <select name="relation" aria-label={a.relations} className={inputClass} defaultValue="out:depends_on">
                {RELATION_KINDS.map((k) => (
                  <option key={`out:${k}`} value={`out:${k}`}>
                    {a.kinds[k]}
                  </option>
                ))}
                <option value="in:depends_on">{a.reverseKinds.depends_on}</option>
                <option value="in:installed_on">{a.reverseKinds.installed_on}</option>
              </select>
              <select name="otherId" required aria-label={a.pick} className={inputClass} defaultValue="">
                <option value="">{a.pick}</option>
                {options
                  .filter((o) => o.id !== asset.id)
                  .map((o) => (
                    <option key={o.id} value={o.id}>
                      {assetLabel(o)}
                    </option>
                  ))}
              </select>
            </ActionForm>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5" data-testid="asset-tickets">
            <h2 className="font-semibold">{a.history}</h2>
            {data.tickets.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">{a.noTickets}</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-2 text-sm">
                {data.tickets.map((x) => (
                  <li key={x.id}>
                    <Link href={`/app/tickets/${x.number}`} className="text-teal-800 hover:underline">
                      {formatTicketNumber(x.number)} {x.title}
                    </Link>
                    <span className="mt-0.5 flex items-center gap-2 text-xs text-slate-500">
                      <StatusBadge status={x.status} label={t.tickets.statuses[x.status]} />
                      {formatDate(x.createdAt, locale, me.tenant.timezone)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {me.role === "admin" ? (
            <section className="rounded-xl border border-red-200 bg-white p-5">
              <p className="text-xs text-slate-500">{a.deleteHint}</p>
              <ActionForm
                action={deleteAssetAction}
                errors={a.errors}
                submitLabel={a.delete}
                className="mt-3"
                submitClassName="rounded-lg px-3 py-1.5 text-sm font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-50"
              >
                <input type="hidden" name="id" value={asset.id} />
              </ActionForm>
            </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}
