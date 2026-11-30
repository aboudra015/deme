import { IncidentBanner } from "@/components/incident-banner";
import { ActionForm } from "@/components/action-form";
import { KbSuggestions } from "@/components/kb-suggestions";
import { SubmissionKey } from "@/components/submission-key";
import { Field, inputClass } from "@/components/ui";
import Link from "next/link";
import { CHANGE_TYPES, LEVELS, RISK_LEVELS, TICKET_TYPES, type TicketType } from "@/db/schema";
import { features } from "@/server/billing/plans";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";
import { listMembers, listStaff, listTeamsAndCategories } from "@/server/tickets/service";
import { assetLabel, myAssets } from "@/server/assets";
import { createTicketAction } from "../actions";

export default async function NewTicketPage(props: PageProps<"/app/tickets/new">) {
  const me = await requireUser();
  const { t } = await getMessages();
  const staff = isStaff(me.role);
  const sp = await props.searchParams;
  const allowed: TicketType[] = staff && features(me.tenant.plan).itil ? [...TICKET_TYPES] : ["incident", "request"];
  const asked = (Array.isArray(sp.type) ? sp.type[0] : sp.type) as TicketType;
  const type: TicketType = allowed.includes(asked) ? asked : "incident";
  const it = t.tickets.itil;
  const f = t.tickets.fields;

  const [{ teams, categories }, agents, members, equipment] = await Promise.all([
    listTeamsAndCategories(me.tenant.id),
    staff ? listStaff(me.tenant.id) : [],
    staff ? listMembers(me.tenant.id) : [],
    // Le demandeur peut désigner l'un de ses équipements ; les agents rattachent les actifs depuis le ticket.
    !staff && features(me.tenant.plan).assets ? myAssets({ userId: me.id, tenantId: me.tenant.id, role: me.role }) : [],
  ]);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <IncidentBanner actor={{ userId: me.id, tenantId: me.tenant.id, role: me.role }} plan={me.tenant.plan} t={t} />
      <h1 className="text-2xl font-bold">{t.nav.newTicket}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ActionForm action={createTicketAction} errors={t.tickets.errors} submitLabel={t.tickets.create}>
          <input type="hidden" name="type" value={type} />
          <SubmissionKey />
          <nav aria-label={f.type} className="flex flex-wrap gap-2">
            {allowed.map((ty) => (
              <Link
                key={ty}
                href={`/app/tickets/new?type=${ty}`}
                aria-current={ty === type ? "page" : undefined}
                className={`rounded-full px-3 py-1 text-sm font-medium ${
                  ty === type ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-teal-800"
                }`}
              >
                {t.tickets.types[ty]}
              </Link>
            ))}
          </nav>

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

          {type === "change" ? (
            <div className="grid gap-4 rounded-lg border border-purple-200 bg-purple-50 p-4 sm:grid-cols-2">
              <p className="text-sm text-purple-900 sm:col-span-2">{it.cabHint}</p>
              <Field label={it.changeType}>
                <select name="changeType" defaultValue="normal" className={inputClass}>
                  {CHANGE_TYPES.map((c) => (
                    <option key={c} value={c}>
                      {it.changeTypes[c]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={it.risk}>
                <select name="risk" defaultValue="medium" className={inputClass}>
                  {RISK_LEVELS.map((r) => (
                    <option key={r} value={r}>
                      {it.risks[r]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={it.plannedStart}>
                <input type="datetime-local" name="plannedStart" required className={inputClass} />
              </Field>
              <Field label={it.plannedEnd}>
                <input type="datetime-local" name="plannedEnd" required className={inputClass} />
              </Field>
              <div className="sm:col-span-2">
                <Field label={it.implementationPlan}>
                  <textarea name="implementationPlan" rows={3} className={inputClass} />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field label={it.rollbackPlan}>
                  <textarea name="rollbackPlan" rows={2} className={inputClass} />
                </Field>
              </div>
            </div>
          ) : null}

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

          {equipment.length ? (
            <Field label={t.assets.myEquipment} hint={t.assets.myEquipmentHint}>
              <select name="assetId" defaultValue="" className={inputClass}>
                <option value="">—</option>
                {equipment.map((e) => (
                  <option key={e.id} value={e.id}>
                    {assetLabel(e)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}

          <Field label={f.attachments} hint={f.attachmentsHint}>
            <input type="file" name="files" multiple className="text-sm" />
          </Field>
        </ActionForm>
      </div>
    </main>
  );
}
