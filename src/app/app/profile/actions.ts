"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { removePhone, setWhatsappNotify, startPhoneVerification, WhatsAppError } from "@/server/whatsapp/service";

export type ProfileState = { error?: "invalid_phone" | "phone_taken" | "not_available" | "forbidden" | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  if (!features(me.tenant.plan).whatsapp) throw new WhatsAppError("not_available");
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}
function fail(err: unknown): ProfileState {
  if (err instanceof WhatsAppError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

export async function startPhoneAction(_prev: ProfileState, fd: FormData): Promise<ProfileState> {
  try {
    await startPhoneVerification(await actor(), String(fd.get("phone") ?? ""));
  } catch (err) {
    return fail(err);
  }
  redirect("/app/profile");
}

export async function removePhoneAction(): Promise<ProfileState> {
  try {
    await removePhone(await actor());
  } catch (err) {
    return fail(err);
  }
  redirect("/app/profile");
}

export async function notifyAction(_prev: ProfileState, fd: FormData): Promise<ProfileState> {
  try {
    await setWhatsappNotify(await actor(), fd.get("notify") === "on");
  } catch (err) {
    return fail(err);
  }
  redirect("/app/profile");
}
