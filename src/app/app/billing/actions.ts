"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { PAYABLE_PLANS, type PayablePlan } from "@/server/billing/plans";
import { BillingError, choosePlan, switchToFree } from "@/server/billing/service";

export type BillingState = { error?: BillingError["code"] | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}

/** Choix d'une offre payante : redirige vers la page de paiement Nafa (Wave / Orange Money). */
export async function choosePlanAction(_prev: BillingState, fd: FormData): Promise<BillingState> {
  const plan = String(fd.get("plan"));
  let url: string | null;
  try {
    if (!(PAYABLE_PLANS as readonly string[]).includes(plan)) return { error: "invalid" };
    url = (await choosePlan(await actor(), plan as PayablePlan)).paymentUrl;
  } catch (err) {
    if (err instanceof BillingError) return { error: err.code };
    console.error(err);
    return { error: "unknown" };
  }
  revalidatePath("/app/billing");
  redirect(url ?? "/app/billing");
}

export async function switchToFreeAction(prev: BillingState): Promise<BillingState> {
  void prev;
  try {
    await switchToFree(await actor());
  } catch (err) {
    if (err instanceof BillingError) return { error: err.code };
    console.error(err);
    return { error: "unknown" };
  }
  revalidatePath("/app/billing");
  return {};
}
