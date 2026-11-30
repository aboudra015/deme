import { redirect } from "next/navigation";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { isStaff } from "@/server/tickets/rules";
import { listTeamsAndCategories } from "@/server/tickets/service";
import { ArticleForm } from "../article-form";

export default async function NewArticlePage() {
  const me = await requireUser();
  if (!isStaff(me.role)) redirect("/app/kb");
  const { t } = await getMessages();
  const { categories } = await listTeamsAndCategories(me.tenant.id);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{t.kb.newArticle}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ArticleForm t={t} categories={categories} />
      </div>
    </main>
  );
}
