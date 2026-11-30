import Link from "next/link";
import { redirect } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Field, formatDate, inputClass } from "@/components/ui";
import { ASSIGN_MODES, LEVELS, TICKET_CHANNELS, TICKET_STATUSES, TICKET_TYPES, WEBHOOK_EVENTS, type automationRules } from "@/db/schema";
import { format, type Messages } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { listCannedResponses, listRules } from "@/server/automation";
import { features } from "@/server/billing/plans";
import { isStaff } from "@/server/tickets/rules";
import { listStaff, listTeamsAndCategories } from "@/server/tickets/service";
import { listEndpoints } from "@/server/webhooks";
import { deleteCannedAction, deleteRuleAction, createEndpointAction, saveCannedAction, saveRuleAction } from "./actions";
import { EndpointButtons } from "./endpoint-buttons";

const TABS = ["rules", "canned", "webhooks"] as const;
type Tab = (typeof TABS)[number];

export default async function AutomationPage(props: PageProps<"/app/automation">) {
  const me = await requireUser();
  const plan = features(me.tenant.plan);
  if (!isStaff(me.role) || !plan.automation) redirect(me.role === "admin" ? "/app/billing" : "/app");
  const { locale, t } = await getMessages();
  const a = t.automation;
  const admin = me.role === "admin";
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  const sp = await props.searchParams;
  const asked = (Array.isArray(sp.tab) ? sp.tab[0] : sp.tab) as Tab;
  // Les agents n'ont accès qu'aux réponses types.
  const tabs: Tab[] = admin ? (plan.api ? [...TABS] : ["rules", "canned"]) : ["canned"];
  const tab: Tab = tabs.includes(asked) ? asked : tabs[0];

  return (
    <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{a.title}</h1>
      <nav className="mt-4 flex gap-2" aria-label={a.title}>
        {tabs.map((x) => (
          <Link
            key={x}
            href={`/app/automation?tab=${x}`}
            aria-current={x === tab ? "page" : undefined}
            className={`rounded-full px-3 py-1 text-sm font-medium ${x === tab ? "bg-teal-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:text-teal-800"}`}
          >
            {a.tabs[x]}
          </Link>
        ))}
      </nav>
      {tab === "rules" ? <RulesTab t={t} actorTenant={me.tenant.id} rules={await listRules(actor)} /> : null}
      {tab === "canned" ? <CannedTab t={t} items={await listCannedResponses(actor)} /> : null}
      {tab === "webhooks" ? <WebhooksTab t={t} locale={locale} tz={me.tenant.timezone} endpoints={await listEndpoints(actor)} /> : null}
    </main>
  );
}

type Rule = typeof automationRules.$inferSelect;

async function RulesTab({ t, rules, actorTenant }: { t: Messages; rules: Rule[]; actorTenant: string }) {
  const r = t.automation.rules;
  const [refs, staff] = await Promise.all([listTeamsAndCategories(actorTenant), listStaff(actorTenant)]);
  const summary = (rule: Rule) => {
    const c = rule.conditions;
    const parts = [
      c.types.length ? `${r.types} ${c.types.map((x) => t.tickets.types[x as keyof typeof t.tickets.types]).join(" / ")}` : "",
      c.categoryIds.length ? `${r.categories} ${c.categoryIds.map((id) => refs.categories.find((x) => x.id === id)?.name ?? "?").join(" / ")}` : "",
      c.channels.length ? `${r.channels} ${c.channels.map((x) => t.tickets.channels[x as keyof typeof t.tickets.channels]).join(" / ")}` : "",
      c.keywords.length ? `${r.keywords} ${c.keywords.join(", ")}` : "",
    ].filter(Boolean);
    return parts.join(" · ") || r.summaryAny;
  };
  return (
    <section className="mt-6">
      <p className="text-sm text-slate-600">{r.lead}</p>
      {rules.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">{r.none}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3" data-testid="rules-list">
          {rules.map((rule) => (
            <li key={rule.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600">{rule.position}</span>
                <span className="font-semibold">{rule.name}</span>
                <span className={`text-xs font-medium ${rule.active ? "text-emerald-700" : "text-slate-500"}`}>{rule.active ? r.active : r.inactive}</span>
                <span className="ml-auto text-xs text-slate-500">{format(r.hits, { n: rule.hits })}</span>
              </div>
              <p className="mt-1 text-sm text-slate-600">{summary(rule)}</p>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm font-medium text-teal-800">{r.edit}</summary>
                <RuleForm t={t} rule={rule} refs={refs} staff={staff} />
                <ActionForm action={deleteRuleAction} errors={t.automation.errors} submitLabel={r.delete} className="mt-2" submitClassName="text-sm text-red-700 hover:underline">
                  <input type="hidden" name="id" value={rule.id} />
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="new-rule">
        <h2 className="font-semibold">{r.newRule}</h2>
        <RuleForm t={t} refs={refs} staff={staff} position={rules.length + 1} />
      </div>
    </section>
  );
}

function RuleForm({
  t,
  rule,
  refs,
  staff,
  position,
}: {
  t: Messages;
  rule?: Rule;
  refs: Awaited<ReturnType<typeof listTeamsAndCategories>>;
  staff: { id: string; name: string }[];
  position?: number;
}) {
  const r = t.automation.rules;
  const c = rule?.conditions;
  const box = (name: string, value: string, label: string, checked: boolean) => (
    <label key={value} className="flex items-center gap-1.5 text-sm">
      <input type="checkbox" name={name} value={value} defaultChecked={checked} /> {label}
    </label>
  );
  return (
    <ActionForm action={saveRuleAction} errors={t.automation.errors} submitLabel={r.save} className="mt-3 flex flex-col gap-4">
      {rule ? <input type="hidden" name="id" value={rule.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-[1fr_6rem_auto] sm:items-end">
        <Field label={r.name}>
          <input name="name" required minLength={2} maxLength={80} defaultValue={rule?.name} className={inputClass} />
        </Field>
        <Field label={r.position}>
          <input name="position" type="number" min={0} max={999} defaultValue={rule?.position ?? position ?? 1} className={inputClass} />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm">
          <input type="checkbox" name="active" defaultChecked={rule?.active ?? true} /> {r.active}
        </label>
      </div>
      <fieldset className="rounded-lg bg-slate-50 p-3">
        <legend className="px-1 text-sm font-semibold">{r.when}</legend>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm text-slate-500">{r.types}</span>
            {TICKET_TYPES.map((x) => box("types", x, t.tickets.types[x], !!c?.types.includes(x)))}
          </div>
          {refs.categories.length ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm text-slate-500">{r.categories}</span>
              {refs.categories.map((x) => box("categoryIds", x.id, x.name, !!c?.categoryIds.includes(x.id)))}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="text-sm text-slate-500">{r.channels}</span>
            {TICKET_CHANNELS.map((x) => box("channels", x, t.tickets.channels[x], !!c?.channels.includes(x)))}
          </div>
          <Field label={r.keywords} hint={r.keywordsHint}>
            <input name="keywords" defaultValue={c?.keywords.join(", ")} className={inputClass} />
          </Field>
        </div>
      </fieldset>
      <fieldset className="rounded-lg bg-teal-50/60 p-3">
        <legend className="px-1 text-sm font-semibold">{r.then}</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={r.team}>
            <select name="setTeamId" defaultValue={rule?.setTeamId ?? ""} className={inputClass}>
              <option value="">{r.keep}</option>
              {refs.teams.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label={r.assign}>
            <select name="assignMode" defaultValue={rule?.assignMode ?? "none"} className={inputClass}>
              {ASSIGN_MODES.map((m) => (
                <option key={m} value={m}>
                  {r.assignModes[m]}
                </option>
              ))}
            </select>
          </Field>
          <Field label={r.assignee}>
            <select name="setAssigneeId" defaultValue={rule?.setAssigneeId ?? ""} className={inputClass}>
              <option value="">—</option>
              {staff.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {(["setImpact", "setUrgency"] as const).map((k) => (
              <Field key={k} label={k === "setImpact" ? r.impact : r.urgency}>
                <select name={k} defaultValue={rule?.[k] ? String(rule[k]) : ""} className={inputClass}>
                  <option value="">{r.keep}</option>
                  {LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {t.tickets.levels[l]}
                    </option>
                  ))}
                </select>
              </Field>
            ))}
          </div>
        </div>
      </fieldset>
    </ActionForm>
  );
}

function CannedTab({ t, items }: { t: Messages; items: Awaited<ReturnType<typeof listCannedResponses>> }) {
  const c = t.automation.canned;
  const form = (item?: (typeof items)[number]) => (
    <ActionForm action={saveCannedAction} errors={t.automation.errors} submitLabel={c.save} className="mt-3 flex flex-col gap-3">
      {item ? <input type="hidden" name="id" value={item.id} /> : null}
      <Field label={c.title}>
        <input name="title" required minLength={2} maxLength={80} defaultValue={item?.title} className={inputClass} />
      </Field>
      <Field label={c.body}>
        <textarea name="body" required rows={4} maxLength={5000} defaultValue={item?.body} className={inputClass} />
      </Field>
      <Field label={c.setStatus}>
        <select name="setStatus" defaultValue={item?.setStatus ?? ""} className={`${inputClass} sm:max-w-xs`}>
          <option value="">{c.keep}</option>
          {TICKET_STATUSES.filter((s) => s !== "awaiting_approval" && s !== "new").map((s) => (
            <option key={s} value={s}>
              {t.tickets.statuses[s]}
            </option>
          ))}
        </select>
      </Field>
    </ActionForm>
  );
  return (
    <section className="mt-6">
      <p className="text-sm text-slate-600">{c.lead}</p>
      {items.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">{c.none}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3" data-testid="canned-list">
          {items.map((item) => (
            <li key={item.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{item.title}</span>
                {item.setStatus ? <span className="text-xs text-slate-500">→ {t.tickets.statuses[item.setStatus]}</span> : null}
                <span className="ml-auto text-xs text-slate-500">{format(c.uses, { n: item.uses })}</span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{item.body}</p>
              <details className="mt-2">
                <summary className="cursor-pointer text-sm font-medium text-teal-800">{t.automation.rules.edit}</summary>
                {form(item)}
                <ActionForm action={deleteCannedAction} errors={t.automation.errors} submitLabel={c.delete} className="mt-2" submitClassName="text-sm text-red-700 hover:underline">
                  <input type="hidden" name="id" value={item.id} />
                </ActionForm>
              </details>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">{c.newOne}</h2>
        {form()}
      </div>
    </section>
  );
}

function WebhooksTab({ t, endpoints, locale, tz }: { t: Messages; endpoints: Awaited<ReturnType<typeof listEndpoints>>; locale: string; tz: string }) {
  const w = t.automation.webhooks;
  const tone = { pending: "text-amber-700", success: "text-emerald-700", failed: "text-red-700" } as const;
  return (
    <section className="mt-6">
      <p className="text-sm text-slate-600">{w.lead}</p>
      {endpoints.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-slate-500">{w.none}</p>
      ) : (
        <ul className="mt-4 flex flex-col gap-3" data-testid="webhook-list">
          {endpoints.map((e) => (
            <li key={e.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <p className="break-all font-mono text-sm font-medium">{e.url}</p>
              {e.description ? <p className="text-sm text-slate-600">{e.description}</p> : null}
              <p className="mt-1 text-xs text-slate-500">{e.events.map((x) => w.eventNames[x]).join(" · ")}</p>
              {!e.active ? (
                <p className="mt-1 text-sm font-medium text-red-700">{e.disabledReason ? format(w.disabled, { reason: e.disabledReason }) : w.paused}</p>
              ) : null}
              <details className="mt-2">
                <summary className="cursor-pointer text-sm text-teal-800">{w.showSecret}</summary>
                <code className="mt-1 block break-all rounded bg-slate-100 px-2 py-1 font-mono text-xs select-all">{e.secret}</code>
              </details>
              <EndpointButtons id={e.id} active={e.active} t={w} errors={t.automation.errors} />
              <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-slate-500">{w.recent}</h3>
              {e.deliveries.length === 0 ? (
                <p className="text-sm text-slate-500">{w.noDeliveries}</p>
              ) : (
                <ul className="mt-1 divide-y divide-slate-100 text-sm">
                  {e.deliveries.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-x-3 py-1">
                      <span className="font-mono text-xs">{d.event}</span>
                      <span className={`font-medium ${tone[d.status]}`}>{w.statuses[d.status]}</span>
                      <span className="text-xs text-slate-500">
                        {formatDate(d.createdAt, locale, tz)} · {format(w.attempts, { n: d.attempts })}
                        {d.lastError ? ` · ${d.lastError}` : ""}
                        {d.status === "pending" && d.attempts > 0 ? ` · ${format(w.nextTry, { date: formatDate(d.nextAttemptAt, locale, tz) })}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="new-webhook">
        <h2 className="font-semibold">{w.newOne}</h2>
        <ActionForm action={createEndpointAction} errors={t.automation.errors} submitLabel={w.create} className="mt-3 flex flex-col gap-3">
          <Field label={w.url}>
            <input name="url" type="url" required placeholder="https://" className={inputClass} />
          </Field>
          <Field label={w.description}>
            <input name="description" maxLength={200} className={inputClass} />
          </Field>
          <fieldset>
            <legend className="mb-1 text-sm font-medium text-slate-700">{w.events}</legend>
            <div className="flex flex-col gap-1">
              {WEBHOOK_EVENTS.map((ev) => (
                <label key={ev} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="events" value={ev} defaultChecked={ev !== "ticket.updated"} />
                  <span>{w.eventNames[ev]}</span> <code className="text-xs text-slate-500">{ev}</code>
                </label>
              ))}
            </div>
          </fieldset>
        </ActionForm>
        <p className="mt-4 text-xs text-slate-500">{w.signatureHelp}</p>
      </div>
    </section>
  );
}
