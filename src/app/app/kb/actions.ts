"use server";

import { redirect } from "next/navigation";
import { KB_AUDIENCES, KB_STATUSES, type KbAudience, type KbStatus } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { createArticle, deleteArticle, KbError, updateArticle } from "@/server/kb";

export type KbState = { error?: "not_found" | "forbidden" | "invalid" | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}

function input(fd: FormData) {
  const status = String(fd.get("status"));
  const audience = String(fd.get("audience"));
  return {
    title: String(fd.get("title") ?? ""),
    body: String(fd.get("body") ?? ""),
    categoryId: String(fd.get("categoryId") ?? "") || null,
    status: ((KB_STATUSES as readonly string[]).includes(status) ? status : "") as KbStatus,
    audience: ((KB_AUDIENCES as readonly string[]).includes(audience) ? audience : "") as KbAudience,
  };
}

export async function saveArticleAction(_prev: KbState, fd: FormData): Promise<KbState> {
  const id = String(fd.get("id") ?? "");
  let savedId: string;
  try {
    const a = id ? await updateArticle(await actor(), id, input(fd)) : await createArticle(await actor(), input(fd));
    savedId = a.id;
  } catch (err) {
    if (err instanceof KbError) return { error: err.code };
    console.error(err);
    return { error: "unknown" };
  }
  redirect(`/app/kb/${savedId}`);
}

export async function deleteArticleAction(fd: FormData) {
  await deleteArticle(await actor(), String(fd.get("id") ?? ""));
  redirect("/app/kb");
}
