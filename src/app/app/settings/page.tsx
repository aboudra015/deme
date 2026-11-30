import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { formatDate, inputClass } from "@/components/ui";
import { ROLES } from "@/db/schema";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { supportAddress } from "@/server/mail/mailer";
import { listMembersWithStatus } from "@/server/members";
import { features } from "@/server/billing/plans";
import { getSlaSettings } from "@/server/sla/settings";
import { changeRoleAction, revokeAction } from "./actions";
import { InviteForm } from "./invite-form";
import { SlaForm } from "./sla-form";

export default async function SettingsPage() {
  const me = await requireUser();
  if (me.role !== "admin") redirect("/app");
  const { locale, t } = await getMessages();
  const st = t.settings;
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  const [{ members, pending }, sla] = await Promise.all([listMembersWithStatus(actor), getSlaSettings(actor)]);
  const address = supportAddress(me.tenant.slug);
  const roles = ROLES.map((r) => ({ value: r, label: t.app.roles[r] }));

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{st.title}</h1>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">{st.supportEmail}</h2>
        {address ? (
          <>
            <p className="mt-2 font-mono text-teal-800" data-testid="support-address">
              {address}
            </p>
            <p className="mt-2 text-sm text-slate-600">{st.supportEmailLead}</p>
          </>
        ) : (
          <p className="mt-2 text-sm text-slate-500">{st.supportEmailOff}</p>
        )}
      </section>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">{st.invite}</h2>
        <p className="mb-4 mt-1 text-sm text-slate-600">{st.inviteLead}</p>
        <InviteForm
          roles={roles}
          errors={st.errors}
          labels={{
            name: st.name,
            email: st.email,
            role: st.role,
            submit: st.sendInvite,
            invited: st.invited,
            link: st.inviteLink,
          }}
        />
      </section>

      {pending.length ? (
        <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 font-semibold">{st.pending}</h2>
          <ul className="divide-y divide-slate-100 text-sm">
            {pending.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>
                  <span className="font-medium">{p.name}</span> · {p.email} · {t.app.roles[p.role]}{" "}
                  <span className="text-slate-500">
                    ({format(st.expires, { date: formatDate(p.expiresAt, locale, me.tenant.timezone) })})
                  </span>
                </span>
                <form action={revokeAction}>
                  <input type="hidden" name="invitationId" value={p.id} />
                  <button className="text-sm font-medium text-red-700 hover:underline">{st.revoke}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" id="sla">
        <h2 className="font-semibold">{st.sla.title}</h2>
        <p className="mb-4 mt-1 text-sm text-slate-600">{st.sla.lead}</p>
        {!features(me.tenant.plan).sla ? (
          <p className="mb-4 rounded-lg bg-slate-100 p-3 text-sm text-slate-700">
            {t.billing.locked}{" "}
            <a href="/app/billing" className="font-semibold text-teal-800 underline">
              {t.billing.banner.cta}
            </a>
          </p>
        ) : null}
        <SlaForm
          t={st.sla}
          priorities={t.tickets.priorities}
          initial={{ ...sla.calendar, policies: [1, 2, 3, 4].map((p) => sla.policies[p as 1 | 2 | 3 | 4]) }}
        />
      </section>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 font-semibold">{st.members}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-2 pr-3">{st.name}</th>
                <th className="py-2 pr-3">{st.email}</th>
                <th className="py-2">{st.role}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {members.map((m) => (
                <tr key={m.id}>
                  <td className="py-2 pr-3 font-medium">
                    {m.name}
                    {m.id === me.id ? <span className="ml-1 text-xs text-slate-500">({st.you})</span> : null}
                    {!m.hasAccount ? (
                      <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{st.contact}</span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 text-slate-600">{m.email}</td>
                  <td className="py-2">
                    {m.id === me.id ? (
                      t.app.roles[m.role]
                    ) : (
                      <ActionForm
                        action={changeRoleAction}
                        errors={st.errors}
                        submitLabel={st.changeRole}
                        className="flex items-center gap-2"
                        submitClassName="rounded-lg px-2 py-1 text-sm font-medium text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50"
                      >
                        <input type="hidden" name="userId" value={m.id} />
                        <select
                          name="role"
                          defaultValue={m.role}
                          aria-label={`${st.role} — ${m.name}`}
                          className={`${inputClass} w-auto py-1 text-sm`}
                        >
                          {roles.map((r) => (
                            <option key={r.value} value={r.value}>
                              {r.label}
                            </option>
                          ))}
                        </select>
                      </ActionForm>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
