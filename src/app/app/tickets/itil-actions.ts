"use server";

import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { decideApproval, linkToProblem, TicketError, updateItilDetails } from "@/server/tickets/service";
import type { TicketFormState } from "./actions";

async function actor() {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}
const str = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
function fail(err: unknown): TicketFormState {
  if (err instanceof TicketError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

export async function decideApprovalAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  const decision = str(fd, "decision") === "rejected" ? "rejected" : "approved";
  try {
    await decideApproval(await actor(), str(fd, "ticketId"), decision, str(fd, "comment"));
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(str(fd, "number"))}`);
}

export async function linkProblemAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  try {
    await linkToProblem(await actor(), str(fd, "ticketId"), str(fd, "problemId") || null);
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(str(fd, "number"))}`);
}

export async function saveItilDetailsAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  const opt = (k: string) => (fd.has(k) ? str(fd, k) : undefined);
  try {
    await updateItilDetails(await actor(), str(fd, "ticketId"), {
      rootCause: opt("rootCause"),
      workaround: opt("workaround"),
      implementationPlan: opt("implementationPlan"),
      rollbackPlan: opt("rollbackPlan"),
    });
  } catch (err) {
    return fail(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(str(fd, "number"))}`);
}
