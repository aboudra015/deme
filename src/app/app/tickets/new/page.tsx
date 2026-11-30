import { ActionForm } from "@/components/action-form";
import { KbSuggestions } from "@/components/kb-suggestions";
import { Field, inputClass } from "@/components/ui";
import { LEVELS, TICKET_TYPES } from "@/db/schema";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";
import { listMembers, listStaff, listTeamsAndCategories } from "@/server/tickets/service";
import { createTicketAction } from "../actions";

export default async function NewTicketPage() {
  const me = await requireUser();
  const { t } = await getMessages();
  const staff = isStaff(me.role);
  const f = t.tickets.fields;

  const [{ teams, categories }, agents, members] = await Promise.all([
    listTeamsAndCategories(me.tenant.id),
    staff ? listStaff(me.tenant.id) : [],
    staff ? listMembers(me.tenant.id) : [],
  ]);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{t.nav.newTicket}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ActionForm action={createTicketAction} errors={t.tickets.errors} submitLabel={t.tickets.create}>
          <fieldset className="flex gap-4">
            <legend className="mb-1 text-sm font-medium text-slate-700">{f.type}</legend>
            {TICKET_TYPES.map((ty, i) => (
              <label key={ty} className="flex items-center gap-2 text-sm">
                <input type="radio" name="type" value={ty} defaultChecked={i === 0} />
                {t.tickets.types[ty]}
              </label>
            ))}
          </fieldset>

          <Field label={f.title}>
            <input name="title" required minLength={3} maxLength={200} placeholder={f.titleHint} className={inputClass} />
          </Field>
          <KbSuggestions inputName="title" label={t.kb.suggestions} />

          <Field label={f.description}>
            <textarea name="description" rows={5} placeholder={f.descriptionHint} className={inputClass} />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={f.category}>
              <select name="categoryId" defaultValue="" className={inputClass}>
                <option value="">{f.none}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.parentId ? `— ${c.name}` : c.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={f.urgency} hint={f.urgencyHint}>
              <select name="urgency" defaultValue="2" className={inputClass}>
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {t.tickets.levels[l]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          {staff ? (
            <div className="grid gap-4 rounded-lg bg-slate-50 p-4 sm:grid-cols-2">
              <Field label={f.impact} hint={f.impactHint}>
                <select name="impact" defaultValue="2" className={inputClass}>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {t.tickets.levels[l]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={f.onBehalfOf}>
                <select name="requesterId" defaultValue="" className={inputClass}>
                  <option value="">{f.myself}</option>
                  {members
                    .filter((m) => m.id !== me.id)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label={f.team}>
                <select name="teamId" defaultValue="" className={inputClass}>
                  <option value="">{f.none}</option>
                  {teams.map((tm) => (
                    <option key={tm.id} value={tm.id}>
                      {tm.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={f.assignee}>
                <select name="assigneeId" defaultValue="" className={inputClass}>
                  <option value="">{f.unassigned}</option>
                  {agents.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          ) : null}

          <Field label={f.attachments} hint={f.attachmentsHint}>
            <input type="file" name="files" multiple className="text-sm" />
          </Field>
        </ActionForm>
      </div>
    </main>
  );
}
