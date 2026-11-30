import Link from "next/link";
import { inputClass } from "@/components/ui";
import { formatDate } from "@/components/ui";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { listArticles } from "@/server/kb";
import { isStaff } from "@/server/tickets/rules";

export default async function KbPage(props: PageProps<"/app/kb">) {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const sp = await props.searchParams;
  const q = (Array.isArray(sp.q) ? sp.q[0] : sp.q)?.slice(0, 200) ?? "";
  const staff = isStaff(me.role);
  const articles = await listArticles({ userId: me.id, tenantId: me.tenant.id, role: me.role }, { q });

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">{t.kb.title}</h1>
        {staff ? (
          <Link href="/app/kb/new" className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-teal-800 ring-1 ring-slate-300 hover:bg-slate-50">
            + {t.kb.newArticle}
          </Link>
        ) : null}
      </div>
      <p className="mt-1 text-slate-600">{t.kb.lead}</p>

      <form action="/app/kb" className="mt-5 flex gap-2">
        <input name="q" defaultValue={q} placeholder={t.kb.search} aria-label={t.kb.search} className={inputClass} />
        <button className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800">{t.kb.searchButton}</button>
      </form>

      {articles.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">{t.kb.empty}</p>
      ) : (
        <ul className="mt-6 flex flex-col gap-3">
          {articles.map((a) => (
            <li key={a.id} className="rounded-xl border border-slate-200 bg-white p-4 hover:border-teal-600">
              <Link href={`/app/kb/${a.id}`} className="block">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{a.title}</span>
                  {a.status === "draft" ? (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600">{t.kb.badges.draft}</span>
                  ) : null}
                  {a.audience === "internal" ? (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">{t.kb.badges.internal}</span>
                  ) : null}
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-slate-600">{a.excerpt}</p>
                <p className="mt-2 text-xs text-slate-500">
                  {a.categoryName ? `${a.categoryName} · ` : ""}
                  {format(t.kb.updated, { date: formatDate(a.updatedAt, locale, me.tenant.timezone) })}
                  {staff ? ` · ${format(t.kb.views, { n: a.views })}` : ""}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
