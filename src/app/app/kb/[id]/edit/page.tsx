import { notFound, redirect } from "next/navigation";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { getArticle, KbError } from "@/server/kb";
import { isStaff } from "@/server/tickets/rules";
import { listTeamsAndCategories } from "@/server/tickets/service";
import { ArticleForm } from "../../article-form";

export default async function EditArticlePage(props: PageProps<"/app/kb/[id]/edit">) {
  const me = await requireUser();
  if (!isStaff(me.role)) redirect("/app/kb");
  const { t } = await getMessages();
  const { id } = await props.params;
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  let article;
  try {
    article = (await getArticle(actor, id)).article;
  } catch (err) {
    if (err instanceof KbError) notFound();
    throw err;
  }
  const { categories } = await listTeamsAndCategories(me.tenant.id);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{t.kb.edit}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ArticleForm t={t} categories={categories} article={article} />
      </div>
    </main>
  );
}
