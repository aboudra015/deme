import { ActionForm } from "@/components/action-form";
import { Field, inputClass } from "@/components/ui";
import { KB_AUDIENCES, KB_STATUSES, type kbArticles } from "@/db/schema";
import type { Messages } from "@/i18n/messages";
import { saveArticleAction } from "./actions";

export function ArticleForm({
  t,
  categories,
  article,
}: {
  t: Messages;
  categories: { id: string; name: string; parentId: string | null }[];
  article?: typeof kbArticles.$inferSelect;
}) {
  const f = t.kb.fields;
  return (
    <ActionForm action={saveArticleAction} errors={t.kb.errors} submitLabel={t.kb.save}>
      {article ? <input type="hidden" name="id" value={article.id} /> : null}
      <Field label={f.title}>
        <input name="title" required minLength={3} maxLength={200} defaultValue={article?.title} className={inputClass} />
      </Field>
      <Field label={f.body} hint={f.bodyHint}>
        <textarea name="body" rows={14} defaultValue={article?.body} className={inputClass} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={f.category}>
          <select name="categoryId" defaultValue={article?.categoryId ?? ""} className={inputClass}>
            <option value="">{t.tickets.fields.none}</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.parentId ? `— ${c.name}` : c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.status}>
          <select name="status" defaultValue={article?.status ?? "draft"} className={inputClass}>
            {KB_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t.kb.statuses[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={f.audience}>
          <select name="audience" defaultValue={article?.audience ?? "public"} className={inputClass}>
            {KB_AUDIENCES.map((a) => (
              <option key={a} value={a}>
                {t.kb.audiences[a]}
              </option>
            ))}
          </select>
        </Field>
      </div>
    </ActionForm>
  );
}
