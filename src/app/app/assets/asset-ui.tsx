import { ActionForm } from "@/components/action-form";
import { currentTime, Field, inputClass } from "@/components/ui";
import { ASSET_STATUSES, ASSET_TYPES, type assets, type AssetStatus } from "@/db/schema";
import type { Messages } from "@/i18n/messages";
import { saveAssetAction } from "./actions";

const STATUS_TONE: Record<AssetStatus, string> = {
  in_use: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  in_stock: "bg-sky-50 text-sky-800 ring-sky-200",
  maintenance: "bg-amber-50 text-amber-800 ring-amber-200",
  retired: "bg-slate-100 text-slate-600 ring-slate-200",
};

export function AssetStatusBadge({ status, t }: { status: AssetStatus; t: Messages }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_TONE[status]}`}>{t.assets.statuses[status]}</span>
  );
}

/** Garantie expirée ou finissant dans les 30 jours. */
export function WarrantyBadge({ end, t }: { end: string | null; t: Messages }) {
  if (!end) return null;
  const days = (Date.parse(`${end}T23:59:59Z`) - currentTime().getTime()) / 86_400_000;
  if (days > 30) return null;
  return (
    <span className={`text-xs font-medium ${days < 0 ? "text-red-700" : "text-amber-700"}`}>
      {days < 0 ? t.assets.warrantyExpired : t.assets.warrantySoon}
    </span>
  );
}

export function AssetForm({
  t,
  asset,
  members,
}: {
  t: Messages;
  asset?: typeof assets.$inferSelect;
  members: { id: string; name: string }[];
}) {
  const a = t.assets;
  const f = a.fields;
  return (
    <ActionForm action={saveAssetAction} errors={a.errors} submitLabel={a.save}>
      {asset ? <input type="hidden" name="id" value={asset.id} /> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`${f.name} *`}>
          <input name="name" required minLength={2} maxLength={200} defaultValue={asset?.name} className={inputClass} />
        </Field>
        <Field label={f.tag}>
          <input name="tag" maxLength={60} defaultValue={asset?.tag ?? ""} className={inputClass} />
        </Field>
        <Field label={f.type}>
          <select name="type" defaultValue={asset?.type ?? "computer"} className={inputClass}>
            {ASSET_TYPES.map((x) => (
              <option key={x} value={x}>
                {a.types[x]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.status}>
          <select name="status" defaultValue={asset?.status ?? "in_use"} className={inputClass}>
            {ASSET_STATUSES.map((x) => (
              <option key={x} value={x}>
                {a.statuses[x]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.manufacturer}>
          <input name="manufacturer" maxLength={200} defaultValue={asset?.manufacturer ?? ""} className={inputClass} />
        </Field>
        <Field label={f.model}>
          <input name="model" maxLength={200} defaultValue={asset?.model ?? ""} className={inputClass} />
        </Field>
        <Field label={f.serialNumber}>
          <input name="serialNumber" maxLength={200} defaultValue={asset?.serialNumber ?? ""} className={inputClass} />
        </Field>
        <Field label={f.location}>
          <input name="location" maxLength={200} defaultValue={asset?.location ?? ""} className={inputClass} />
        </Field>
        <Field label={f.assignedTo}>
          <select name="assignedToId" defaultValue={asset?.assignedToId ?? ""} className={inputClass}>
            <option value="">{a.unassigned}</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label={f.purchaseDate}>
            <input type="date" name="purchaseDate" defaultValue={asset?.purchaseDate ?? ""} className={inputClass} />
          </Field>
          <Field label={f.warrantyEnd}>
            <input type="date" name="warrantyEnd" defaultValue={asset?.warrantyEnd ?? ""} className={inputClass} />
          </Field>
        </div>
      </div>
      <Field label={f.notes}>
        <textarea name="notes" rows={3} maxLength={5000} defaultValue={asset?.notes ?? ""} className={inputClass} />
      </Field>
    </ActionForm>
  );
}
