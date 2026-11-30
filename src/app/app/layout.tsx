import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { SiteHeader } from "@/components/site-header";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";

export default async function AppLayout({ children }: LayoutProps<"/app">) {
  const me = await requireUser();
  const { t } = await getMessages();
  const links = [
    { href: "/app", label: t.nav.dashboard },
    { href: "/app/tickets", label: isStaff(me.role) ? t.nav.tickets : t.nav.myRequests },
    { href: "/app/kb", label: t.nav.kb },
    ...(isStaff(me.role) ? [{ href: "/app/reports", label: t.nav.reports }] : []),
    ...(me.role === "admin" ? [{ href: "/app/settings", label: t.nav.settings }] : []),
  ];

  return (
    <>
      <SiteHeader>
        <span className="hidden text-slate-500 sm:inline">{me.tenant.name}</span>
        <form action={logoutAction}>
          <button className="font-medium text-slate-700 hover:text-teal-800">{t.common.logout}</button>
        </form>
      </SiteHeader>
      <nav className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-1 px-4 text-sm">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="px-3 py-2.5 font-medium text-slate-600 hover:text-teal-800">
              {l.label}
            </Link>
          ))}
          <Link
            href="/app/tickets/new"
            className="ml-auto my-1.5 rounded-lg bg-teal-700 px-3 py-1.5 font-semibold text-white hover:bg-teal-800"
          >
            + {t.nav.newTicket}
          </Link>
        </div>
      </nav>
      {children}
    </>
  );
}
