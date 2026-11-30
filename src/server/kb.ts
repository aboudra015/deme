import { and, desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { withTenant, type Tx } from "@/db/client";
import {
  categories,
  KB_AUDIENCES,
  KB_STATUSES,
  kbArticles,
  user,
  type KbAudience,
  type KbStatus,
} from "@/db/schema";
import { isStaff } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Base de connaissances : articles rédigés par les agents.
 * Les demandeurs ne voient que les articles publiés et publics ; les agents voient aussi
 * les brouillons et les procédures internes.
 */

export class KbError extends Error {
  constructor(public code: "not_found" | "forbidden" | "invalid") {
    super(code);
  }
}

export type ArticleInput = {
  title: string;
  body: string;
  categoryId?: string | null;
  status: KbStatus;
  audience: KbAudience;
};

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

/** Ce qu'un acteur a le droit de voir. */
function visibility(actor: Actor): SQL | undefined {
  return isStaff(actor.role) ? undefined : and(eq(kbArticles.status, "published"), eq(kbArticles.audience, "public"));
}

/** Mots de la recherche, nettoyés (lettres et chiffres uniquement) pour construire une requête plein texte sûre. */
function words(q: string): string[] {
  return (q.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).slice(0, 12);
}

const fields = {
  id: kbArticles.id,
  title: kbArticles.title,
  status: kbArticles.status,
  audience: kbArticles.audience,
  views: kbArticles.views,
  updatedAt: kbArticles.updatedAt,
  categoryName: categories.name,
};

export async function listArticles(actor: Actor, opts: { q?: string } = {}) {
  const q = opts.q?.trim().slice(0, 200) ?? "";
  return withTenant(actor.tenantId, async (tx) => {
    const base = tx.select({ ...fields, excerpt: sql<string>`left(${kbArticles.body}, 180)` }).from(kbArticles).leftJoin(
      categories,
      eq(categories.id, kbArticles.categoryId),
    );
    if (!q) return base.where(visibility(actor)).orderBy(desc(kbArticles.updatedAt)).limit(200);

    // Plein texte (français, avec racines : « imprimantes » trouve « imprimante ») + titre approchant.
    const ts = sql`websearch_to_tsquery('french', ${q})`;
    const match = or(sql`${kbArticles.search} @@ ${ts}`, ilike(kbArticles.title, `%${q.replace(/[%_\\]/g, "\\$&")}%`));
    return base
      .where(and(visibility(actor), match))
      .orderBy(desc(sql`ts_rank(${kbArticles.search}, ${ts})`), desc(kbArticles.updatedAt))
      .limit(50);
  });
}

/** Suggestions pendant la saisie d'un ticket : articles publiés partageant au moins un mot du titre. */
export async function suggestArticles(actor: Actor, text: string, limit = 3) {
  const w = words(text);
  if (w.length === 0) return [];
  const query = w.join(" | ");
  return withTenant(actor.tenantId, (tx) => {
    const ts = sql`to_tsquery('french', ${query})`;
    return tx
      .select({ id: kbArticles.id, title: kbArticles.title })
      .from(kbArticles)
      .where(
        and(
          eq(kbArticles.status, "published"),
          isStaff(actor.role) ? undefined : eq(kbArticles.audience, "public"),
          sql`${kbArticles.search} @@ ${ts}`,
        ),
      )
      .orderBy(desc(sql`ts_rank(${kbArticles.search}, ${ts})`))
      .limit(limit);
  });
}

export async function getArticle(actor: Actor, id: string, opts: { countView?: boolean } = {}) {
  if (!isUuid(id)) throw new KbError("not_found");
  return withTenant(actor.tenantId, async (tx) => {
    const [row] = await tx
      .select({ article: kbArticles, categoryName: categories.name, authorName: user.name })
      .from(kbArticles)
      .leftJoin(categories, eq(categories.id, kbArticles.categoryId))
      .leftJoin(user, eq(user.id, kbArticles.authorId))
      .where(and(eq(kbArticles.id, id), visibility(actor)));
    if (!row) throw new KbError("not_found");
    if (opts.countView && row.article.authorId !== actor.userId) {
      await tx
        .update(kbArticles)
        .set({ views: sql`${kbArticles.views} + 1`, updatedAt: row.article.updatedAt })
        .where(eq(kbArticles.id, id));
    }
    return row;
  });
}

async function validate(tx: Tx, input: ArticleInput) {
  const title = input.title?.trim() ?? "";
  const body = input.body?.trim() ?? "";
  if (title.length < 3 || title.length > 200 || body.length > 50_000) throw new KbError("invalid");
  if (!(KB_STATUSES as readonly string[]).includes(input.status)) throw new KbError("invalid");
  if (!(KB_AUDIENCES as readonly string[]).includes(input.audience)) throw new KbError("invalid");
  const categoryId = input.categoryId || null;
  if (categoryId) {
    if (!isUuid(categoryId)) throw new KbError("invalid");
    const [c] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, categoryId));
    if (!c) throw new KbError("invalid");
  }
  return { title, body, categoryId, status: input.status, audience: input.audience };
}

export async function createArticle(actor: Actor, input: ArticleInput) {
  if (!isStaff(actor.role)) throw new KbError("forbidden");
  return withTenant(actor.tenantId, async (tx) => {
    const values = await validate(tx, input);
    const [a] = await tx
      .insert(kbArticles)
      .values({ ...values, tenantId: actor.tenantId, authorId: actor.userId })
      .returning();
    return a;
  });
}

export async function updateArticle(actor: Actor, id: string, input: ArticleInput) {
  if (!isStaff(actor.role)) throw new KbError("forbidden");
  if (!isUuid(id)) throw new KbError("not_found");
  return withTenant(actor.tenantId, async (tx) => {
    const values = await validate(tx, input);
    const [a] = await tx.update(kbArticles).set(values).where(eq(kbArticles.id, id)).returning();
    if (!a) throw new KbError("not_found");
    return a;
  });
}

export async function deleteArticle(actor: Actor, id: string) {
  if (!isStaff(actor.role)) throw new KbError("forbidden");
  if (!isUuid(id)) throw new KbError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(kbArticles).where(eq(kbArticles.id, id)));
}
