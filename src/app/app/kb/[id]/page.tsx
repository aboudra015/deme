import Link from "next/link";
import { notFound } from "next/navigation";
import { formatDate } from "@/components/ui";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { getArticle, KbError } from "@/server/kb";
import { isStaff } from "@/server/tickets/rules";
import { deleteArticleAction } from "../actions";

export default async function ArticlePage(props: PageProps<"/app/kb/[id]">) {
  const me = await requireUser();
  const { locale, t } = await getMessages();
  const { id } = await props.params;
  const staff = isStaff(me.role);
  let data: Awaited<ReturnType<typeof getArticle>>;
  try {
    data = await getArticle({ userId: me.id, tenantId: me.tenant.id, role: me.role }, id, { countView: true });
  } catch (err) {
    if (err instanceof KbError) notFound();
    throw err;
  }
  const a = data.article;

  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <Link href="/app/kb" className="text-sm font-medium text-teal-800 hover:underline">
        {t.kb.back}
      </Link>
      <h1 className="mt-3 text-2xl font-bold">{a.title}</h1>
      <p className="mt-2 text-sm text-slate-500">
        {data.categoryName ? `${data.categoryName} · ` : ""}
        {format(t.kb.updated, { date: formatDate(a.updatedAt, locale, me.tenant.timezone) })}
        {data.authorName ? ` · ${format(t.kb.by, { name: data.authorName })}` : ""}
        {staff ? ` · ${format(t.kb.views, { n: a.views })}` : ""}
      </p>
      {staff ? (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{t.kb.statuses[a.status]}</span>
          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-700">{t.kb.audiences[a.audience]}</span>
        </div>
      ) : null}
      <article className="mt-6 whitespace-pre-wrap rounded-xl border border-slate-200 bg-white p-6 leading-relaxed text-slate-800">
        {a.body}
      </article>
      {staff ? (
        <div className="mt-6 flex items-center gap-4">
          <Link href={`/app/kb/${a.id}/edit`} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800">
            {t.kb.edit}
          </Link>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-red-700">{t.kb.delete}</summary>
            <form action={deleteArticleAction} className="mt-2">
              <input type="hidden" name="id" value={a.id} />
              <button className="rounded-lg bg-red-700 px-3 py-1.5 text-sm font-semibold text-white">{t.kb.deleteConfirm}</button>
            </form>
          </details>
        </div>
      ) : null}
    </main>
  );
}
