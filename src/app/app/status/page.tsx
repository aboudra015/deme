import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { StatusView } from "@/components/status-view";
import { Field, inputClass } from "@/components/ui";
import { INCIDENT_STATES, SERVICE_STATUSES } from "@/db/schema";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { appUrl } from "@/server/mail/mailer";
import { statusForMembers } from "@/server/status-page";
import { isStaff } from "@/server/tickets/rules";
import { addUpdateAction, createIncidentAction, deleteServiceAction, saveServiceAction } from "./actions";

export default async function StatusPage() {
  const me = await requireUser();
  if (!features(me.tenant.plan).statusPage) redirect(me.role === "admin" ? "/app/billing" : "/app");
  const { locale, t } = await getMessages();
  const st = t.status;
  const staff = isStaff(me.role);
  const data = await statusForMembers({ userId: me.id, tenantId: me.tenant.id, role: me.role });

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{st.title}</h1>
      <p className="mt-1 text-slate-600">{st.lead}</p>
      {staff ? (
        <p className="mt-2 text-sm text-slate-500" data-testid="status-public-info">
          {me.tenant.statusPagePublic ? (
            <>
              {format(st.publicLink, { url: "" })}
              <a href={`/status/${me.tenant.slug}`} className="font-medium text-teal-800 hover:underline">
                {appUrl(`/status/${me.tenant.slug}`)}
              </a>
            </>
          ) : (
            st.publicOff
          )}
        </p>
      ) : null}

      <StatusView data={data} t={t} locale={locale} timeZone={me.tenant.timezone} />

      {staff ? (
        <>
          {data.active.map((i) => (
            <details key={i.id} className="mt-3 rounded-xl border border-slate-200 bg-white p-4">
              <summary className="cursor-pointer text-sm font-semibold text-teal-800">
                {st.postUpdate} — {i.title}
              </summary>
              <ActionForm action={addUpdateAction} errors={st.errors} submitLabel={st.publish} className="mt-3 flex flex-col gap-3">
                <input type="hidden" name="incidentId" value={i.id} />
                <Field label={st.fields.state}>
                  <select name="state" defaultValue={i.state} className={inputClass}>
                    {INCIDENT_STATES.map((s) => (
                      <option key={s} value={s}>
                        {st.states[s]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={st.fields.message}>
                  <textarea name="message" rows={3} required minLength={3} className={inputClass} />
                </Field>
              </ActionForm>
            </details>
          ))}

          <section className="mt-8 rounded-xl border border-slate-200 bg-white p-5" data-testid="new-incident">
            <h2 className="font-semibold">{st.newIncident}</h2>
            {data.services.length === 0 ? (
              <p className="mt-2 text-sm text-slate-500">{st.noServices}</p>
            ) : (
              <ActionForm action={createIncidentAction} errors={st.errors} submitLabel={st.publish} className="mt-3 flex flex-col gap-3">
                <Field label={st.fields.title}>
                  <input name="title" required minLength={3} maxLength={160} placeholder={st.fields.titleHint} className={inputClass} />
                </Field>
                <Field label={st.fields.effect}>
                  <select name="effect" defaultValue="degraded" className={inputClass}>
                    {SERVICE_STATUSES.filter((s) => s !== "operational").map((s) => (
                      <option key={s} value={s}>
                        {st.statuses[s]}
                      </option>
                    ))}
                  </select>
                </Field>
                <fieldset>
                  <legend className="mb-1 text-sm font-medium text-slate-700">{st.fields.services}</legend>
                  <div className="flex flex-wrap gap-x-4 gap-y-1">
                    {data.services.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" name="serviceIds" value={s.id} /> {s.name}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Field label={st.fields.message}>
                  <textarea name="message" rows={3} required minLength={3} className={inputClass} />
                </Field>
                <Field label={st.fields.ticket}>
                  <input name="ticketNumber" inputMode="numeric" className={`${inputClass} max-w-40`} />
                </Field>
              </ActionForm>
            )}
          </section>

          <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="manage-services">
            <h2 className="font-semibold">{st.services}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {data.services.map((s) => (
                <li key={s.id}>
                  <details className="rounded-lg border border-slate-100 p-3">
                    <summary className="cursor-pointer text-sm font-medium">{s.name}</summary>
                    <ActionForm action={saveServiceAction} errors={st.errors} submitLabel={st.saveService} className="mt-3 flex flex-col gap-3">
                      <input type="hidden" name="id" value={s.id} />
                      <ServiceFields st={st} values={s} />
                    </ActionForm>
                    {me.role === "admin" ? (
                      <ActionForm
                        action={deleteServiceAction}
                        errors={st.errors}
                        submitLabel={st.deleteService}
                        className="mt-2"
                        submitClassName="text-sm text-red-700 hover:underline"
                      >
                        <input type="hidden" name="id" value={s.id} />
                      </ActionForm>
                    ) : null}
                  </details>
                </li>
              ))}
            </ul>
            <h3 className="mb-2 mt-5 text-sm font-semibold">{st.addService}</h3>
            <ActionForm action={saveServiceAction} errors={st.errors} submitLabel={st.addService} className="flex flex-col gap-3">
              <ServiceFields st={st} values={{ name: "", description: "", position: data.services.length + 1 }} />
            </ActionForm>
          </section>
        </>
      ) : null}
    </main>
  );
}

function ServiceFields({
  st,
  values,
}: {
  st: Awaited<ReturnType<typeof getMessages>>["t"]["status"];
  values: { name: string; description: string; position: number };
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_1fr_6rem]">
      <Field label={st.fields.name}>
        <input name="name" required minLength={2} maxLength={80} defaultValue={values.name} className={inputClass} />
      </Field>
      <Field label={st.fields.description}>
        <input name="description" maxLength={300} defaultValue={values.description} className={inputClass} />
      </Field>
      <Field label={st.fields.position}>
        <input name="position" type="number" min={0} max={999} defaultValue={values.position} className={inputClass} />
      </Field>
    </div>
  );
}
