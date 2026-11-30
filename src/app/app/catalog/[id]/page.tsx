import { notFound, redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { CatalogError, getServiceItem } from "@/server/catalog";
import { submitRequestAction } from "../actions";

export default async function ServiceRequestPage(props: PageProps<"/app/catalog/[id]">) {
  const me = await requireUser();
  if (!features(me.tenant.plan).catalog) redirect("/app");
  const { t } = await getMessages();
  const c = t.tickets.catalog;
  const { id } = await props.params;
  let item;
  try {
    item = await getServiceItem({ userId: me.id, tenantId: me.tenant.id, role: me.role }, id);
  } catch (err) {
    if (err instanceof CatalogError) notFound();
    throw err;
  }

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{item.name}</h1>
      {item.description ? <p className="mt-2 whitespace-pre-wrap text-slate-600">{item.description}</p> : null}
      {item.approverId ? <p className="mt-2 text-sm font-medium text-purple-800">{c.needsApproval}</p> : null}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ActionForm action={submitRequestAction} errors={{ ...c.errors, ...t.tickets.errors }} submitLabel={c.submit}>
          <input type="hidden" name="itemId" value={item.id} />
          {item.fields.map((f) =>
            f.type === "checkbox" ? (
              <label key={f.key} className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" name={f.key} required={f.required} />
                {f.label}
                {f.required ? " *" : ""}
              </label>
            ) : (
              <Field key={f.key} label={`${f.label}${f.required ? " *" : ""}`}>
                {f.type === "textarea" ? (
                  <textarea name={f.key} rows={4} required={f.required} className={inputClass} />
                ) : f.type === "select" ? (
                  <select name={f.key} required={f.required} defaultValue="" className={inputClass}>
                    <option value="">—</option>
                    {f.options?.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    name={f.key}
                    type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"}
                    step={f.type === "number" ? "any" : undefined}
                    required={f.required}
                    className={inputClass}
                  />
                )}
              </Field>
            ),
          )}
          <Field label={c.comment}>
            <textarea name="comment" rows={3} className={inputClass} />
          </Field>
          <Field label={t.tickets.fields.attachments} hint={t.tickets.fields.attachmentsHint}>
            <input type="file" name="files" multiple className="text-sm" />
          </Field>
        </ActionForm>
      </div>
    </main>
  );
}
