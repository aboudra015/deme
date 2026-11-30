"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ASSIGN_MODES, type AssignMode } from "@/db/schema";
import { requireUser } from "@/lib/session";
import {
  AutomationError,
  deleteCannedResponse,
  deleteRule,
  parseKeywords,
  saveCannedResponse,
  saveRule,
} from "@/server/automation";
import { createEndpoint, deleteEndpoint, rotateSecret, testEndpoint, updateEndpoint, WebhookError } from "@/server/webhooks";

export type AutomationState = { error?: string; info?: string; ok?: boolean } | undefined;

async function actor() {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const list = (fd: FormData, k: string) => fd.getAll(k).map(String).filter(Boolean);
const optLevel = (v: string) => (v ? Number(v) : null);
function fail(err: unknown): AutomationState {
  if (err instanceof AutomationError || err instanceof WebhookError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

export async function saveRuleAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  const mode = str(fd, "assignMode");
  try {
    await saveRule(await actor(), str(fd, "id") || null, {
      name: str(fd, "name"),
      position: Number(str(fd, "position")) || 0,
      active: fd.get("active") === "on",
      conditions: { types: list(fd, "types"), categoryIds: list(fd, "categoryIds"), channels: list(fd, "channels"), keywords: parseKeywords(str(fd, "keywords")) },
      setTeamId: str(fd, "setTeamId") || null,
      assignMode: ((ASSIGN_MODES as readonly string[]).includes(mode) ? mode : "none") as AssignMode,
      setAssigneeId: str(fd, "setAssigneeId") || null,
      setImpact: optLevel(str(fd, "setImpact")),
      setUrgency: optLevel(str(fd, "setUrgency")),
    });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/automation?tab=rules");
}

export async function deleteRuleAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  try {
    await deleteRule(await actor(), str(fd, "id"));
  } catch (err) {
    return fail(err);
  }
  redirect("/app/automation?tab=rules");
}

export async function saveCannedAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  try {
    await saveCannedResponse(await actor(), str(fd, "id") || null, { title: str(fd, "title"), body: str(fd, "body"), setStatus: str(fd, "setStatus") || null });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/automation?tab=canned");
}

export async function deleteCannedAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  try {
    await deleteCannedResponse(await actor(), str(fd, "id"));
  } catch (err) {
    return fail(err);
  }
  redirect("/app/automation?tab=canned");
}

export async function createEndpointAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  try {
    await createEndpoint(await actor(), { url: str(fd, "url"), description: str(fd, "description"), events: list(fd, "events") });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/automation?tab=webhooks");
}

/** Actions sur une adresse existante : activer, désactiver, changer le secret, tester, supprimer. */
export async function endpointAction(_prev: AutomationState, fd: FormData): Promise<AutomationState> {
  const id = str(fd, "id");
  const op = str(fd, "op");
  try {
    const a = await actor();
    if (op === "test") {
      const r = await testEndpoint(a, id);
      return { ok: r.ok, info: r.detail };
    }
    if (op === "enable" || op === "disable") await updateEndpoint(a, id, { active: op === "enable" });
    else if (op === "rotate") await rotateSecret(a, id);
    else if (op === "delete") await deleteEndpoint(a, id);
    else return { error: "invalid" };
  } catch (err) {
    return fail(err);
  }
  revalidatePath("/app/automation");
  return {};
}
