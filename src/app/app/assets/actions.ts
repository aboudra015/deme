"use server";

import { redirect } from "next/navigation";
import { ASSET_STATUSES, ASSET_TYPES, RELATION_KINDS, type AssetStatus, type AssetType, type RelationKind } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { addRelation, AssetError, deleteAsset, linkAsset, removeRelation, saveAsset, unlinkAsset } from "@/server/assets";
import { features } from "@/server/billing/plans";
import { decodeCsv, GLPI_KINDS, importGlpiCsv, MAX_IMPORT_BYTES, type GlpiKind, type ImportReport } from "@/server/glpi-import";

export type AssetFormState = { error?: "forbidden" | "invalid" | "not_found" | "duplicate" | "file_too_large" | "unknown" } | undefined;
export type ImportState = (AssetFormState & { report?: ImportReport }) | undefined;

/** Acteur courant ; le parc fait partie des offres Essentiel et plus. */
async function actor() {
  const me = await requireUser();
  if (!features(me.tenant.plan).assets) throw new AssetError("forbidden");
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}
const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
function fail(err: unknown): AssetFormState {
  if (err instanceof AssetError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}
const pick = <T extends string>(list: readonly T[], v: string, fallback: T): T => ((list as readonly string[]).includes(v) ? (v as T) : fallback);

export async function saveAssetAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  const id = str(fd, "id") || null;
  let saved: { id: string };
  try {
    saved = await saveAsset(await actor(), id, {
      tag: str(fd, "tag"),
      name: str(fd, "name"),
      type: pick<AssetType>(ASSET_TYPES, str(fd, "type"), "other"),
      status: pick<AssetStatus>(ASSET_STATUSES, str(fd, "status"), "in_use"),
      serialNumber: str(fd, "serialNumber"),
      manufacturer: str(fd, "manufacturer"),
      model: str(fd, "model"),
      location: str(fd, "location"),
      assignedToId: str(fd, "assignedToId") || null,
      purchaseDate: str(fd, "purchaseDate"),
      warrantyEnd: str(fd, "warrantyEnd"),
      notes: str(fd, "notes"),
    });
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/assets/${saved.id}`);
}

export async function deleteAssetAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  try {
    await deleteAsset(await actor(), str(fd, "id"));
  } catch (err) {
    return fail(err);
  }
  redirect("/app/assets");
}

export async function addRelationAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  const id = str(fd, "id");
  // « est requis par » : la relation est enregistrée dans l'autre sens.
  const [direction, kind] = str(fd, "relation").split(":");
  const reverse = direction === "in";
  const other = str(fd, "otherId");
  try {
    await addRelation(await actor(), reverse ? other : id, reverse ? id : other, pick<RelationKind>(RELATION_KINDS, kind ?? "", "depends_on"));
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/assets/${encodeURIComponent(id)}`);
}

export async function removeRelationAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  try {
    await removeRelation(await actor(), str(fd, "relationId"));
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/assets/${encodeURIComponent(str(fd, "id"))}`);
}

export async function importAction(_prev: ImportState, fd: FormData): Promise<ImportState> {
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "invalid" };
  if (file.size > MAX_IMPORT_BYTES) return { error: "file_too_large" };
  try {
    const text = decodeCsv(new Uint8Array(await file.arrayBuffer()));
    const report = await importGlpiCsv(await actor(), text, {
      kind: pick<GlpiKind>(GLPI_KINDS, str(fd, "kind"), "computer"),
      dryRun: fd.get("dryRun") === "on",
    });
    return { report };
  } catch (err) {
    return fail(err);
  }
}

// ─── Actifs d'un ticket ─────────────────────────────────────────────────────

export async function linkAssetAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  try {
    await linkAsset(await actor(), str(fd, "ticketId"), str(fd, "assetId"));
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(str(fd, "number"))}`);
}

export async function unlinkAssetAction(_prev: AssetFormState, fd: FormData): Promise<AssetFormState> {
  try {
    await unlinkAsset(await actor(), str(fd, "ticketId"), str(fd, "assetId"));
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(str(fd, "number"))}`);
}
