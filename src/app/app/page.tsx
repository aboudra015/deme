import { count } from "drizzle-orm";
import { logoutAction } from "@/app/actions";
import { SiteHeader } from "@/components/site-header";
import { withTenant } from "@/db/client";
import { categories, teams } from "@/db/schema";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { trialDaysLeft } from "@/server/tenants";

export default async function DashboardPage() {
  const me = await requireUser();
  const { t } = await getMessages();

  // Lecture via la RLS : seules les lignes de la structure de l'utilisateur sont visibles.
  const stats = await withTenant(me.tenant.id, async (tx) => {
    const [teamCount] = await tx.select({ n: count() }).from(teams);
    const [categoryCount] = await tx.select({ n: count() }).from(categories);
    return { teams: teamCount.n, categories: categoryCount.n };
  });

  const daysLeft = trialDaysLeft(me.tenant.trialEndsAt);
  const isTrial = me.tenant.plan === "trial";

  return (
    <>
      <SiteHeader>
        <form action={logoutAction}>
          <button className="font-medium text-slate-700 hover:text-teal-800">{t.common.logout}</button>
        </form>
      </SiteHeader>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <p className="text-sm text-slate-500">{me.tenant.name}</p>
        <h1 className="mt-1 text-3xl font-bold">{format(t.app.welcome, { name: me.name })}</h1>

        {isTrial ? (
          <p className="mt-4 inline-block rounded-full bg-amber-50 px-3 py-1 text-sm font-medium text-amber-800">
            {daysLeft > 0 ? format(t.app.trialLeft, { days: daysLeft }) : t.app.trialOver}
          </p>
        ) : null}

        <dl className="mt-8 grid gap-4 sm:grid-cols-4">
          <Stat label={t.app.plan} value={t.app.plans[me.tenant.plan]} />
          <Stat label={t.app.roleLabel} value={t.app.roles[me.role]} />
          <Stat label={t.app.teams} value={stats.teams} />
          <Stat label={t.app.categories} value={stats.categories} />
        </dl>

        <p className="mt-10 rounded-xl border border-dashed border-slate-300 bg-white p-6 text-slate-600">
          {t.app.nextUp}
        </p>
      </main>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">{value}</dd>
    </div>
  );
}
