import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { OfflineBanner } from "@/components/offline-banner";
import { SiteHeader } from "@/components/site-header";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { format } from "@/i18n/messages";
import { features } from "@/server/billing/plans";
import { trialDaysLeft } from "@/server/tenants";
import { isStaff } from "@/server/tickets/rules";
import { isSovereign } from "@/server/edition";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const me = await requireUser();
  const { t } = await getMessages();
  const links = [
    { href: "/app", label: t.nav.dashboard },
    { href: "/app/tickets", label: isStaff(me.role) ? t.nav.tickets : t.nav.myRequests },
    ...(features(me.tenant.plan).catalog ? [{ href: "/app/catalog", label: t.nav.catalog }] : []),
    { href: "/app/kb", label: t.nav.kb },
    ...(features(me.tenant.plan).statusPage ? [{ href: "/app/status", label: t.nav.status }] : []),
    ...(isStaff(me.role) && features(me.tenant.plan).itil ? [{ href: "/app/changes", label: t.nav.changes }] : []),
    ...(isStaff(me.role) && features(me.tenant.plan).assets ? [{ href: "/app/assets", label: t.nav.assets }] : []),
    ...(isStaff(me.role) && features(me.tenant.plan).reports ? [{ href: "/app/reports", label: t.nav.reports }] : []),
    ...(isStaff(me.role) && features(me.tenant.plan).automation ? [{ href: "/app/automation", label: t.nav.automation }] : []),
    ...(me.role === "admin"
      ? [
          { href: "/app/settings", label: t.nav.settings },
          // Souverain : pas d'abonnement, l'offre est acquise.
          ...(isSovereign() ? [] : [{ href: "/app/billing", label: t.nav.billing }]),
        ]
      : []),
  ];

  // Bandeau commercial (administrateurs) : fin d'essai proche, offre Gratuit, facture impayée.
  const tenant = me.tenant;
  const daysLeft = trialDaysLeft(tenant.trialEndsAt);
  const banner =
    me.role !== "admin"
      ? null
      : tenant.billingStatus === "past_due"
        ? { tone: "bg-red-700 text-white", text: t.billing.banner.pastDue }
        : tenant.plan === "trial" && daysLeft <= 3
          ? { tone: "bg-amber-100 text-amber-900", text: format(t.billing.banner.trial, { days: daysLeft }) }
          : tenant.plan === "free"
            ? { tone: "bg-slate-800 text-white", text: t.billing.banner.free }
            : null;

  return (
    <>
      {banner ? (
        <div data-testid="billing-banner" className={`${banner.tone} px-4 py-2 text-center text-sm`}>
          {banner.text}{" "}
          <Link href="/app/billing" className="font-semibold underline">
            {t.billing.banner.cta}
          </Link>
        </div>
      ) : null}
      <SiteHeader>
        <span className="hidden text-slate-500 sm:inline">{me.tenant.name}</span>
        <Link href="/app/profile" className="font-medium text-slate-700 hover:text-teal-800" data-testid="profile-link">
          {t.nav.profile}
        </Link>
        <form action={logoutAction}>
          <button className="font-medium text-slate-700 hover:text-teal-800">{t.common.logout}</button>
        </form>
      </SiteHeader>
      <nav className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-2 px-4 text-sm">
          {/* Sur téléphone, les liens défilent ; sur grand écran, ils passent à la ligne. « Nouveau ticket » reste visible. */}
          <div className="flex min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap lg:flex-wrap lg:overflow-visible">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="px-2.5 py-2.5 font-medium text-slate-600 hover:text-teal-800">
                {l.label}
              </Link>
            ))}
          </div>
          <Link
            href="/app/tickets/new"
            className="my-1.5 shrink-0 whitespace-nowrap rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
          >
            + {t.nav.newTicket}
          </Link>
        </div>
      </nav>
      <OfflineBanner text={t.offline.banner} />
      {children}
    </>
  );
}
