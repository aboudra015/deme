import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { currentTime, Field, formatDate, formatSize, inputClass, PriorityBadge, SlaBadge, StatusBadge } from "@/components/ui";
import { LEVELS, type Priority, type TicketStatus } from "@/db/schema";
import { format, type Messages } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { formatTicketNumber, isStaff, TRANSITIONS } from "@/server/tickets/rules";
import {
  getTicket,
  openProblems,
  listStaff,
  listTeamsAndCategories,
  TicketError,
  type TimelineItem,
} from "@/server/tickets/service";
import { addCommentAction, updateTicketAction } from "../actions";
import { decideApprovalAction, linkProblemAction, saveItilDetailsAction } from "../itil-actions";
import { features } from "@/server/billing/plans";
import Link from "next/link";
import { SurveyForm } from "@/components/survey-form";
import { answerOnTicketAction } from "@/app/survey/actions";
import { surveyForTicket } from "@/server/satisfaction";
import { CannedPicker } from "@/components/canned-picker";
import { fillTemplate, listCannedResponses } from "@/server/automation";
import { linkAssetAction, unlinkAssetAction } from "../../assets/actions";
import { assetLabel, assetOptions, myAssets, ticketAssetsFor } from "@/server/assets";

export default async function TicketPage(props: PageProps<"/app/tickets/[number]">) {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const { number } = await props.params;
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  const staff = isStaff(me.role);
  const tz = me.tenant.timezone;

  let data: Awaited<ReturnType<typeof getTicket>>;
  try {
    data = await getTicket(actor, Number(number));
  } catch (err) {
    if (err instanceof TicketError) notFound();
    throw err;
  }
  const { ticket } = data;
  const frozen = ticket.status === "closed" || ticket.status === "cancelled";
  const f = t.tickets.fields;

  const [refs, agents] = staff && !frozen
    ? await Promise.all([listTeamsAndCategories(me.tenant.id), listStaff(me.tenant.id)])
    : [null, []];

  const statusOptions: TicketStatus[] = [ticket.status, ...TRANSITIONS[ticket.status]];
  const it = t.tickets.itil;
  const itil = features(me.tenant.plan).itil;
  const myApproval = data.approvals.find((a) => a.approverId === me.id && a.status === "pending");
  const problems = staff && itil && ticket.type === "incident" && !frozen ? await openProblems(actor) : [];
  // Parc : agents, ou demandeur sur son propre ticket (un approbateur n'y a pas accès).
  const showAssets = features(me.tenant.plan).assets && (staff || ticket.requesterId === me.id);
  const [ticketAssetsData, assetChoices] = showAssets
    ? await Promise.all([ticketAssetsFor(actor, ticket.id), frozen ? [] : staff ? assetOptions(actor) : myAssets(actor)])
    : [null, []];
  const linkable = ticketAssetsData ? assetChoices.filter((o) => !ticketAssetsData.linked.some((l) => l.id === o.id)) : [];
  const as = t.assets;
  // Enquête de satisfaction : le demandeur la voit sur son ticket résolu (en plus du lien reçu par email).
  const survey = ticket.requesterId === me.id ? await surveyForTicket(actor, ticket.id) : null;
  // Réponses types (agents, offre avec automatisations) : variables remplacées pour ce ticket.
  const canned =
    staff && !frozen && features(me.tenant.plan).automation
      ? (await listCannedResponses(actor)).map((c) => ({
          id: c.id,
          title: c.title,
          text: fillTemplate(c.body, {
            requester: data.requesterName ?? "",
            number: ticket.number,
            title: ticket.title,
            agent: me.name,
          }),
          statusLabel: c.setStatus ? t.tickets.statuses[c.setStatus] : null,
        }))
      : [];

  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
      <p className="font-mono text-sm text-slate-500">
        {formatTicketNumber(ticket.number)} · {t.tickets.types[ticket.type]}
      </p>
      <h1 className="mt-1 text-2xl font-bold">{ticket.title}</h1>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <StatusBadge status={ticket.status} label={t.tickets.statuses[ticket.status]} />
        <PriorityBadge priority={ticket.priority} label={t.tickets.priorities[ticket.priority]} />
        {staff ? <SlaBadge ticket={ticket} labels={t.tickets.sla} /> : null}
      </div>

      <div className="mt-8 grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0">
          {ticket.description ? (
            <div className="whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-5 text-slate-800">
              {ticket.description}
            </div>
          ) : null}
          {data.attachments.length ? <Attachments files={data.attachments} /> : null}

          {data.approvals.length ? (
            <section className="mt-6 rounded-xl border border-purple-200 bg-white p-5" data-testid="approvals">
              <h2 className="mb-3 font-semibold">{it.approvals}</h2>
              <ul className="flex flex-col gap-1 text-sm">
                {data.approvals.map((a) => (
                  <li key={a.approverId}>
                    <span className="font-medium">{a.name}</span> — {it.approvalStatus[a.status]}
                    {a.comment ? <span className="text-slate-500"> · {a.comment}</span> : null}
                  </li>
                ))}
              </ul>
              {myApproval && ticket.status === "awaiting_approval" ? (
                <ActionForm
                  action={decideApprovalAction}
                  errors={t.tickets.errors}
                  submitLabel={it.approve}
                  className="mt-4 flex flex-col gap-3"
                >
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <input type="hidden" name="number" value={ticket.number} />
                  <textarea name="comment" rows={2} placeholder={it.rejectReason} aria-label={it.rejectReason} className={inputClass} />
                  <div className="flex gap-4 text-sm">
                    <label className="flex items-center gap-2">
                      <input type="radio" name="decision" value="approved" defaultChecked /> {it.approve}
                    </label>
                    <label className="flex items-center gap-2">
                      <input type="radio" name="decision" value="rejected" /> {it.reject}
                    </label>
                  </div>
                </ActionForm>
              ) : null}
            </section>
          ) : null}

          {ticket.type === "change" && staff ? (
            <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="change-panel">
              <h2 className="mb-3 font-semibold">{it.change}</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                <dt className="text-slate-500">{it.changeType}</dt>
                <dd>{ticket.changeType ? it.changeTypes[ticket.changeType] : "—"}</dd>
                <dt className="text-slate-500">{it.risk}</dt>
                <dd>{ticket.risk ? it.risks[ticket.risk] : "—"}</dd>
                <dt className="text-slate-500">{it.plannedStart}</dt>
                <dd>{ticket.plannedStart ? formatDate(ticket.plannedStart, locale, tz) : "—"}</dd>
                <dt className="text-slate-500">{it.plannedEnd}</dt>
                <dd>{ticket.plannedEnd ? formatDate(ticket.plannedEnd, locale, tz) : "—"}</dd>
              </dl>
              <ActionForm action={saveItilDetailsAction} errors={t.tickets.errors} submitLabel={it.saveDetails} className="mt-4 flex flex-col gap-3">
                <input type="hidden" name="ticketId" value={ticket.id} />
                <input type="hidden" name="number" value={ticket.number} />
                <Field label={it.implementationPlan}>
                  <textarea name="implementationPlan" rows={4} defaultValue={ticket.implementationPlan ?? ""} disabled={frozen} className={inputClass} />
                </Field>
                <Field label={it.rollbackPlan}>
                  <textarea name="rollbackPlan" rows={3} defaultValue={ticket.rollbackPlan ?? ""} disabled={frozen} className={inputClass} />
                </Field>
              </ActionForm>
            </section>
          ) : null}

          {ticket.type === "problem" && staff ? (
            <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="problem-panel">
              <h2 className="mb-3 font-semibold">{it.problem}</h2>
              <ActionForm action={saveItilDetailsAction} errors={t.tickets.errors} submitLabel={it.saveDetails} className="flex flex-col gap-3">
                <input type="hidden" name="ticketId" value={ticket.id} />
                <input type="hidden" name="number" value={ticket.number} />
                <Field label={it.rootCause}>
                  <textarea name="rootCause" rows={3} defaultValue={ticket.rootCause ?? ""} disabled={frozen} className={inputClass} />
                </Field>
                <Field label={it.workaround} hint={it.workaroundHint}>
                  <textarea name="workaround" rows={3} defaultValue={ticket.workaround ?? ""} disabled={frozen} className={inputClass} />
                </Field>
              </ActionForm>
              <h3 className="mb-2 mt-5 text-sm font-semibold">{it.linkedIncidents}</h3>
              {data.linkedIncidents.length === 0 ? (
                <p className="text-sm text-slate-500">{it.noLinked}</p>
              ) : (
                <ul className="flex flex-col gap-1 text-sm">
                  {data.linkedIncidents.map((i) => (
                    <li key={i.id}>
                      <Link href={`/app/tickets/${i.number}`} className="text-teal-800 hover:underline">
                        {formatTicketNumber(i.number)} {i.title}
                      </Link>{" "}
                      <StatusBadge status={i.status} label={t.tickets.statuses[i.status]} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}

          {ticket.type === "incident" && staff && (data.problem || problems.length) ? (
            <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="problem-link">
              <h2 className="mb-3 font-semibold">{it.linkProblem}</h2>
              {data.problem ? (
                <p className="mb-3 text-sm">
                  <Link href={`/app/tickets/${data.problem.number}`} className="text-teal-800 hover:underline">
                    {formatTicketNumber(data.problem.number)} {data.problem.title}
                  </Link>
                </p>
              ) : null}
              {!frozen && itil ? (
                <ActionForm action={linkProblemAction} errors={t.tickets.errors} submitLabel={it.link} className="flex flex-wrap items-end gap-3">
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <input type="hidden" name="number" value={ticket.number} />
                  <select name="problemId" defaultValue={ticket.problemId ?? ""} aria-label={it.linkProblem} className={`${inputClass} w-auto`}>
                    <option value="">{it.noProblem}</option>
                    {problems.map((p) => (
                      <option key={p.id} value={p.id}>
                        {formatTicketNumber(p.number)} {p.title}
                      </option>
                    ))}
                  </select>
                </ActionForm>
              ) : null}
            </section>
          ) : null}

          {survey?.open ? (
            <section className="mt-6 rounded-xl border border-teal-200 bg-white p-5" data-testid="ticket-survey">
              <h2 className="mb-3 font-semibold">{t.survey.onTicket}</h2>
              {survey.rating ? <p className="mb-3 text-sm text-slate-600">{format(t.survey.yourRating, { rating: survey.rating })}</p> : null}
              <SurveyForm action={answerOnTicketAction} hidden={{ ticketId: ticket.id }} initial={survey} t={t.survey} />
            </section>
          ) : null}

          {ticketAssetsData && (ticketAssetsData.linked.length || linkable.length) ? (
            <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-testid="ticket-assets">
              <h2 className="mb-3 font-semibold">{as.onTicket}</h2>
              {ticketAssetsData.linked.length ? (
                <ul className="flex flex-col gap-1 text-sm">
                  {ticketAssetsData.linked.map((l) => (
                    <li key={l.id} className="flex items-center justify-between gap-2">
                      {staff ? (
                        <Link href={`/app/assets/${l.id}`} className="text-teal-800 hover:underline">
                          {assetLabel(l)}
                        </Link>
                      ) : (
                        <span>{assetLabel(l)}</span>
                      )}
                      <span className="flex items-center gap-3">
                        <span className="text-xs text-slate-500">{as.types[l.type]}</span>
                        {staff && !frozen ? (
                          <ActionForm
                            action={unlinkAssetAction}
                            errors={as.errors}
                            submitLabel={as.unlink}
                            submitClassName="text-xs text-slate-500 hover:text-red-700"
                          >
                            <input type="hidden" name="ticketId" value={ticket.id} />
                            <input type="hidden" name="number" value={ticket.number} />
                            <input type="hidden" name="assetId" value={l.id} />
                          </ActionForm>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {ticketAssetsData.impacted.length ? (
                <div className="mt-4 rounded-lg bg-amber-50 p-3" data-testid="impacted-assets">
                  <h3 className="text-sm font-semibold text-amber-900">{as.impacted}</h3>
                  <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {ticketAssetsData.impacted.map((i) => (
                      <li key={i.id}>
                        <Link href={`/app/assets/${i.id}`} className="text-amber-900 underline">
                          {assetLabel(i)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {linkable.length ? (
                <ActionForm action={linkAssetAction} errors={as.errors} submitLabel={as.link} className="mt-4 flex flex-wrap items-end gap-3">
                  <input type="hidden" name="ticketId" value={ticket.id} />
                  <input type="hidden" name="number" value={ticket.number} />
                  <select name="assetId" required defaultValue="" aria-label={as.pick} className={`${inputClass} w-auto max-w-full`}>
                    <option value="">{as.pick}</option>
                    {linkable.map((o) => (
                      <option key={o.id} value={o.id}>
                        {assetLabel(o)}
                      </option>
                    ))}
                  </select>
                </ActionForm>
              ) : null}
            </section>
          ) : null}

          <h2 className="mt-8 text-lg font-semibold">{t.tickets.history}</h2>
          <ol className="mt-3 flex flex-col gap-3">
            {data.timeline.map((item) => (
              <TimelineEntry key={item.id} item={item} t={t} locale={locale} tz={tz} />
            ))}
          </ol>

          {frozen ? (
            <p className="mt-6 rounded-lg bg-slate-100 p-4 text-sm text-slate-600">{t.tickets.frozen}</p>
          ) : (
            <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="mb-3 font-semibold">{t.tickets.addComment}</h3>
              <ActionForm action={addCommentAction} errors={t.tickets.errors} submitLabel={t.tickets.send}>
                <input type="hidden" name="ticketId" value={ticket.id} />
                <input type="hidden" name="number" value={ticket.number} />
                <CannedPicker items={canned} targetId="comment-body" t={t.automation.canned} />
                <textarea
                  id="comment-body"
                  name="body"
                  rows={4}
                  aria-label={t.tickets.addComment}
                  placeholder={t.tickets.commentPlaceholder}
                  className={inputClass}
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <input type="file" name="files" multiple className="text-sm" aria-label={f.attachments} />
                  {staff ? (
                    <label className="flex items-center gap-2 text-sm text-slate-700">
                      <input type="checkbox" name="isInternal" />
                      {t.tickets.internalNote}
                    </label>
                  ) : null}
                </div>
              </ActionForm>
            </section>
          )}
        </div>

        <aside className="flex flex-col gap-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-3 font-semibold">{t.tickets.details}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <Detail label={f.requester} value={data.requesterName ?? f.none} />
              <Detail label={f.assignee} value={data.assigneeName ?? f.unassigned} />
              <Detail label={f.team} value={data.teamName ?? f.none} />
              <Detail label={f.category} value={data.categoryName ?? f.none} />
              <Detail label={f.impact} value={t.tickets.levels[ticket.impact]} />
              <Detail label={f.urgency} value={t.tickets.levels[ticket.urgency]} />
              <Detail label={f.channel} value={t.tickets.channels[ticket.channel]} />
              <Detail label={f.created} value={formatDate(ticket.createdAt, locale, tz)} />
            </dl>
          </section>

          {staff && ticket.resolutionDueAt ? (
            <section className="rounded-xl border border-slate-200 bg-white p-5" data-testid="sla-panel">
              <h2 className="mb-3 font-semibold">{t.tickets.sla.title}</h2>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
                <SlaLine
                  label={t.tickets.sla.response}
                  due={ticket.responseDueAt}
                  doneAt={ticket.firstResponseAt}
                  breached={Boolean(ticket.responseBreachedAt)}
                  paused={false}
                  t={t}
                  locale={locale}
                  tz={tz}
                />
                <SlaLine
                  label={t.tickets.sla.resolution}
                  due={ticket.resolutionDueAt}
                  doneAt={ticket.resolvedAt}
                  breached={Boolean(ticket.resolutionBreachedAt)}
                  paused={Boolean(ticket.slaPausedAt) && ticket.status === "pending"}
                  t={t}
                  locale={locale}
                  tz={tz}
                />
              </dl>
            </section>
          ) : null}

          {staff && !frozen && refs ? (
            <section className="rounded-xl border border-teal-200 bg-white p-5">
              <h2 className="mb-3 font-semibold">{t.tickets.manage}</h2>
              <ActionForm
                action={updateTicketAction}
                errors={t.tickets.errors}
                submitLabel={t.tickets.save}
                className="flex flex-col gap-3"
              >
                <input type="hidden" name="ticketId" value={ticket.id} />
                <input type="hidden" name="number" value={ticket.number} />
                <Field label={f.status}>
                  <select name="status" defaultValue={ticket.status} className={inputClass}>
                    {statusOptions.map((st) => (
                      <option key={st} value={st}>
                        {t.tickets.statuses[st]}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={f.assignee}>
                  <select name="assigneeId" defaultValue={ticket.assigneeId ?? ""} className={inputClass}>
                    <option value="">{f.unassigned}</option>
                    {agents.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={f.team}>
                  <select name="teamId" defaultValue={ticket.teamId ?? ""} className={inputClass}>
                    <option value="">{f.none}</option>
                    {refs.teams.map((tm) => (
                      <option key={tm.id} value={tm.id}>
                        {tm.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label={f.category}>
                  <select name="categoryId" defaultValue={ticket.categoryId ?? ""} className={inputClass}>
                    <option value="">{f.none}</option>
                    {refs.categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.parentId ? `— ${c.name}` : c.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={f.impact}>
                    <select name="impact" defaultValue={String(ticket.impact)} className={inputClass}>
                      {LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {t.tickets.levels[l]}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label={f.urgency}>
                    <select name="urgency" defaultValue={String(ticket.urgency)} className={inputClass}>
                      {LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {t.tickets.levels[l]}
                        </option>
                      ))}
                    </select>
                  </Field>
                </div>
              </ActionForm>
            </section>
          ) : null}
        </aside>
      </div>
    </main>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-slate-900">{value}</dd>
    </>
  );
}

function SlaLine({
  label,
  due,
  doneAt,
  breached,
  paused,
  t,
  locale,
  tz,
}: {
  label: string;
  due: Date | null;
  doneAt: Date | null;
  breached: boolean;
  paused: boolean;
  t: Messages;
  locale: string;
  tz: string;
}) {
  if (!due) return null;
  const s = t.tickets.sla;
  let state: React.ReactNode;
  if (doneAt) {
    const ok = doneAt <= due && !breached;
    state = <span className={ok ? "text-emerald-700" : "text-red-700"}>{ok ? `✓ ${s.met}` : `⛔ ${s.missed}`}</span>;
  } else if (paused) {
    state = <span className="text-slate-500">⏸ {s.paused}</span>;
  } else if (breached || due <= currentTime()) {
    state = <span className="font-semibold text-red-700">⛔ {s.missed}</span>;
  } else {
    state = <span className="text-slate-700">{format(s.due, { date: formatDate(due, locale, tz) })}</span>;
  }
  return (
    <>
      <dt className="text-slate-500">{label}</dt>
      <dd>{state}</dd>
    </>
  );
}

function Attachments({ files }: { files: { id: string; filename: string; mimeType: string; size: number }[] }) {
  return (
    <ul className="mt-3 flex flex-wrap gap-2">
      {files.map((a) => (
        <li key={a.id} className="flex flex-col gap-1">
          {/* Note vocale (WhatsApp) : écoute directe ; rien n'est téléchargé avant d'appuyer sur lecture. */}
          {a.mimeType.startsWith("audio/") ? (
            <audio controls preload="none" src={`/app/attachments/${a.id}`} className="h-9 max-w-full" />
          ) : null}
          <a
            href={`/app/attachments/${a.id}`}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-sm text-slate-700 hover:bg-slate-200"
          >
            📎 {a.filename} <span className="text-slate-500">({formatSize(a.size)})</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function eventValue(t: Messages, type: string, raw: string | null, label: string | null) {
  if ((type === "sla_warning" || type === "sla_breached") && raw) {
    return t.tickets.sla.kinds[raw as "response" | "resolution"] ?? raw;
  }
  if (type === "status_changed" && raw) return t.tickets.statuses[raw as TicketStatus] ?? raw;
  if (type === "priority_changed" && raw) return t.tickets.priorities[Number(raw) as Priority] ?? raw;
  if (type === "assignee_changed" && !raw) return t.tickets.fields.unassigned;
  // Agent, équipe, catégorie : nom résolu côté serveur (jamais l'identifiant brut).
  if (type === "assignee_changed" || type === "team_changed" || type === "category_changed") return label ?? t.tickets.fields.none;
  // Autres événements (problème, actif, motif de refus) : la valeur enregistrée est déjà lisible.
  return label ?? raw ?? t.tickets.fields.none;
}

function TimelineEntry({ item, t, locale, tz }: { item: TimelineItem; t: Messages; locale: string; tz: string }) {
  const when = formatDate(item.at, locale, tz);
  if (item.kind === "event") {
    const text = format(t.tickets.events[item.type], {
      from: eventValue(t, item.type, item.fromValue, item.fromLabel),
      to: eventValue(t, item.type, item.toValue, item.toLabel),
    });
    return (
      <li className="px-1 text-sm text-slate-500">
        <span className="font-medium text-slate-700">
          {item.actorName ?? (item.type.startsWith("sla_") ? t.tickets.sla.system : t.tickets.someone)}
        </span>{" "}
        <span className={item.type === "sla_breached" ? "font-medium text-red-700" : item.type === "sla_warning" ? "text-amber-700" : ""}>
          {text}
        </span>
        <span className="ml-2 text-xs">{when}</span>
      </li>
    );
  }
  return (
    <li
      className={`rounded-xl border p-4 ${
        item.isInternal ? "border-amber-200 bg-amber-50" : "border-slate-200 bg-white"
      }`}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-slate-800">{item.authorName ?? t.tickets.someone}</span>
        <span className="text-xs text-slate-500">{when}</span>
        {item.isInternal ? (
          <span className="rounded bg-amber-200 px-1.5 py-0.5 text-xs font-medium text-amber-900">
            {t.tickets.internalBadge}
          </span>
        ) : null}
      </div>
      {item.body ? <p className="whitespace-pre-wrap text-slate-800">{item.body}</p> : null}
      {item.attachments.length ? <Attachments files={item.attachments} /> : null}
    </li>
  );
}
