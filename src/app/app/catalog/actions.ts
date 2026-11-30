"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { CatalogError, saveServiceItem, submitServiceRequest } from "@/server/catalog";
import { TicketError, type FileInput } from "@/server/tickets/service";

export type CatalogState = { error?: "forbidden" | "invalid" | "not_found" | "file_too_large" | "file_type" | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  if (!features(me.tenant.plan).catalog) throw new CatalogError("forbidden");
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}

function fail(err: unknown): CatalogState {
  if (err instanceof CatalogError) return { error: err.code };
  if (err instanceof TicketError && (err.code === "file_too_large" || err.code === "file_type")) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

export async function submitRequestAction(_prev: CatalogState, fd: FormData): Promise<CatalogState> {
  const raw: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (typeof v === "string") raw[k] = v;
  const files: FileInput[] = await Promise.all(
    fd
      .getAll("files")
      .filter((f): f is File => f instanceof File && f.size > 0)
      .slice(0, 3)
      .map(async (f) => ({ filename: f.name, mimeType: f.type || "application/octet-stream", content: Buffer.from(await f.arrayBuffer()) })),
  );
  let number: number;
  try {
    number = (await submitServiceRequest(await actor(), String(fd.get("itemId") ?? ""), raw, files)).number;
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${number}`);
}

export async function saveServiceItemAction(_prev: CatalogState, fd: FormData): Promise<CatalogState> {
  const s = (k: string) => String(fd.get(k) ?? "");
  try {
    await saveServiceItem(await actor(), s("id") || null, {
      name: s("name"),
      description: s("description"),
      fieldsText: s("fields"),
      categoryId: s("categoryId") || null,
      teamId: s("teamId") || null,
      approverId: s("approverId") || null,
      active: fd.get("active") === "on",
    });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/catalog/manage");
}
