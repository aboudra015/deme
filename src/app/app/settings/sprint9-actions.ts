"use server";

import { revalidatePath } from "next/cache";
import { API_SCOPES, type ApiScope } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { ApiKeyError, createApiKey, revokeApiKey } from "@/server/api/keys";
import { features } from "@/server/billing/plans";
import { saveVisibilitySettings, StatusError } from "@/server/status-page";

export type KeyState = { error?: "forbidden" | "invalid" | "not_found" | "unknown"; key?: string } | undefined;

async function actor() {
  const me = await requireUser();
  return { me, actor: { userId: me.id, tenantId: me.tenant.id, role: me.role } };
}
function fail(err: unknown): KeyState {
  if (err instanceof ApiKeyError || err instanceof StatusError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

/** Enquêtes de satisfaction et page d'état publique (administrateurs, offre qui les inclut). */
export async function visibilityAction(_prev: KeyState, fd: FormData): Promise<KeyState> {
  try {
    const { me, actor: a } = await actor();
    if (!features(me.tenant.plan).csat) throw new StatusError("forbidden");
    await saveVisibilitySettings(a, { csatEnabled: fd.get("csatEnabled") === "on", statusPagePublic: fd.get("statusPagePublic") === "on" });
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/app/settings");
  return {};
}

/** Crée une clé : elle est renvoyée une seule fois, pour l'affichage. */
export async function createKeyAction(_prev: KeyState, fd: FormData): Promise<KeyState> {
  const scope = String(fd.get("scope") ?? "");
  try {
    const { key } = await createApiKey((await actor()).actor, {
      name: String(fd.get("name") ?? ""),
      scope: ((API_SCOPES as readonly string[]).includes(scope) ? scope : "read") as ApiScope,
    });
    revalidatePath("/app/settings");
    return { key };
  } catch (err) {
    return fail(err);
  }
}

export async function revokeKeyAction(_prev: KeyState, fd: FormData): Promise<KeyState> {
  try {
    await revokeApiKey((await actor()).actor, String(fd.get("id") ?? ""));
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/app/settings");
  return {};
}
