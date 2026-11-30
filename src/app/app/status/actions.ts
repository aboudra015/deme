"use server";

import { redirect } from "next/navigation";
import { INCIDENT_STATES, SERVICE_STATUSES, type IncidentState, type ServiceStatus } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { addIncidentUpdate, createIncident, deleteService, saveService, StatusError } from "@/server/status-page";

export type StatusFormState = { error?: "forbidden" | "invalid" | "not_found" | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  if (!features(me.tenant.plan).statusPage) throw new StatusError("forbidden");
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "");
function fail(err: unknown): StatusFormState {
  if (err instanceof StatusError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

export async function createIncidentAction(_prev: StatusFormState, fd: FormData): Promise<StatusFormState> {
  const effect = str(fd, "effect");
  const ticket = Number(str(fd, "ticketNumber").replace(/^#/, ""));
  try {
    await createIncident(await actor(), {
      title: str(fd, "title"),
      effect: ((SERVICE_STATUSES as readonly string[]).includes(effect) ? effect : "") as ServiceStatus,
      serviceIds: fd.getAll("serviceIds").map(String),
      message: str(fd, "message"),
      ticketNumber: Number.isInteger(ticket) && ticket > 0 ? ticket : null,
    });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/status");
}

export async function addUpdateAction(_prev: StatusFormState, fd: FormData): Promise<StatusFormState> {
  const state = str(fd, "state");
  try {
    await addIncidentUpdate(await actor(), str(fd, "incidentId"), {
      state: ((INCIDENT_STATES as readonly string[]).includes(state) ? state : "") as IncidentState,
      message: str(fd, "message"),
    });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/status");
}

export async function saveServiceAction(_prev: StatusFormState, fd: FormData): Promise<StatusFormState> {
  try {
    await saveService(await actor(), str(fd, "id") || null, {
      name: str(fd, "name"),
      description: str(fd, "description"),
      position: Number(str(fd, "position")) || 0,
    });
  } catch (err) {
    return fail(err);
  }
  redirect("/app/status");
}

export async function deleteServiceAction(_prev: StatusFormState, fd: FormData): Promise<StatusFormState> {
  try {
    await deleteService(await actor(), str(fd, "id"));
  } catch (err) {
    return fail(err);
  }
  redirect("/app/status");
}
