import { ActionForm } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";
import type { serviceItems } from "@/db/schema";
import type { Messages } from "@/i18n/messages";
import { formatFields } from "@/server/catalog";
import { saveServiceItemAction } from "../actions";

export function ServiceItemForm({
  t,
  item,
  refs,
  members,
}: {
  t: Messages;
  item?: typeof serviceItems.$inferSelect;
  refs: { teams: { id: string; name: string }[]; categories: { id: string; name: string; parentId: string | null }[] };
  members: { id: string; name: string }[];
}) {
  const c = t.tickets.catalog;
  return (
    <ActionForm action={saveServiceItemAction} errors={c.errors} submitLabel={c.save}>
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <Field label={c.name}>
        <input name="name" required minLength={3} maxLength={120} defaultValue={item?.name} className={inputClass} />
      </Field>
      <Field label={c.description}>
        <textarea name="description" rows={2} defaultValue={item?.description} className={inputClass} />
      </Field>
      <Field label={c.fields} hint={c.fieldsHint}>
        <textarea name="fields" rows={6} defaultValue={item ? formatFields(item.fields) : ""} className={`${inputClass} font-mono text-sm`} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t.tickets.fields.category}>
          <select name="categoryId" defaultValue={item?.categoryId ?? ""} className={inputClass}>
            <option value="">—</option>
            {refs.categories.map((x) => (
              <option key={x.id} value={x.id}>
                {x.parentId ? `— ${x.name}` : x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.team}>
          <select name="teamId" defaultValue={item?.teamId ?? ""} className={inputClass}>
            <option value="">—</option>
            {refs.teams.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={c.approver}>
          <select name="approverId" defaultValue={item?.approverId ?? ""} className={inputClass}>
            <option value="">—</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="active" defaultChecked={item?.active ?? true} />
        {c.active}
      </label>
    </ActionForm>
  );
}
