import { ActionForm } from "@/components/action-form";
import { InstallApp } from "@/components/install-app";
import { Field, inputClass } from "@/components/ui";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { whatsappProfile } from "@/server/whatsapp/service";
import { notifyAction, removePhoneAction, startPhoneAction } from "./actions";

const pretty = (digits: string) => `+${digits.replace(/(\d{3})(\d{2})(\d{2})(\d{2})(\d{2})$/, "$1 $2 $3 $4 $5")}`;

export default async function ProfilePage() {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const p = t.profile;
  const w = p.whatsapp;
  const enabled = features(me.tenant.plan).whatsapp;
  const wa = await whatsappProfile({ userId: me.id, tenantId: me.tenant.id, role: me.role });
  const time = (d: Date) =>
    new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { timeStyle: "short", timeZone: me.tenant.timezone }).format(d);

  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{p.title}</h1>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">{p.account}</h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-500">{p.name}</dt>
          <dd>{me.name}</dd>
          <dt className="text-slate-500">{p.email}</dt>
          <dd>{me.email}</dd>
          <dt className="text-slate-500">{p.role}</dt>
          <dd>{t.app.roles[me.role]}</dd>
        </dl>
      </section>

      <section id="whatsapp" className="mt-6 rounded-xl border border-emerald-200 bg-white p-5" data-testid="whatsapp-section">
        <h2 className="font-semibold">{w.title}</h2>
        <p className="mt-1 text-sm text-slate-600">{w.lead}</p>

        {!enabled ? (
          <p className="mt-3 text-sm text-slate-500">{w.locked}</p>
        ) : !wa.number ? (
          <p className="mt-3 text-sm text-slate-500">{w.unavailable}</p>
        ) : wa.phone ? (
          <div className="mt-4 flex flex-col gap-4">
            <p className="font-medium text-emerald-800" data-testid="whatsapp-linked">
              ✓ {format(w.linked, { phone: pretty(wa.phone) })}
            </p>
            <p className="text-sm text-slate-600">{format(w.howTo, { number: pretty(wa.number) })}</p>
            <ActionForm action={notifyAction} errors={w.errors} submitLabel={w.save} className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" name="notify" defaultChecked={wa.notify} />
                {w.notify}
              </label>
            </ActionForm>
            <ActionForm
              action={removePhoneAction}
              errors={w.errors}
              submitLabel={w.remove}
              submitClassName="text-sm font-medium text-red-700 hover:underline"
            >
              {null}
            </ActionForm>
          </div>
        ) : (
          <div className="mt-4 flex flex-col gap-4">
            {wa.pending ? (
              <div className="rounded-lg bg-emerald-50 p-4" data-testid="whatsapp-code">
                <p className="text-sm text-slate-700">{w.step1}</p>
                <p className="mt-1 text-sm text-slate-700">{format(w.step2, { number: pretty(wa.number) })}</p>
                <p className="mt-2 font-mono text-2xl font-bold tracking-wider text-emerald-900">{wa.pending.code}</p>
                <a
                  href={`https://wa.me/${wa.number}?text=${encodeURIComponent(wa.pending.code)}`}
                  className="mt-3 inline-block rounded-lg bg-emerald-600 px-4 py-2 font-semibold text-white hover:bg-emerald-700"
                >
                  {w.openWhatsApp}
                </a>
                <p className="mt-2 text-xs text-slate-500">{format(w.expires, { time: time(wa.pending.expiresAt) })}</p>
              </div>
            ) : null}
            <ActionForm action={startPhoneAction} errors={w.errors} submitLabel={wa.pending ? w.change : w.start}>
              <Field label={w.phone} hint={w.phoneHint}>
                <input
                  name="phone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  defaultValue={wa.pending ? pretty(wa.pending.phone) : ""}
                  className={inputClass}
                />
              </Field>
            </ActionForm>
          </div>
        )}
      </section>

      <section className="mt-6 rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="font-semibold">{p.app.title}</h2>
        <p className="mt-1 mb-3 text-sm text-slate-600">{p.app.lead}</p>
        <InstallApp t={p.app} />
      </section>
    </main>
  );
}
