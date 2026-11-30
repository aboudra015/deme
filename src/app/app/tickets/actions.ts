"use server";

import { linkAsset } from "@/server/assets";
import { countCannedUse, listCannedResponses } from "@/server/automation";
import { isStaff } from "@/server/tickets/rules";
import { redirect } from "next/navigation";
import {
  CHANGE_TYPES,
  LEVELS,
  RISK_LEVELS,
  TICKET_STATUSES,
  TICKET_TYPES,
  type ChangeType,
  type Level,
  type RiskLevel,
  type TicketStatus,
  type TicketType,
} from "@/db/schema";
import { features } from "@/server/billing/plans";
import { fromLocal } from "@/server/sla/calendar";
import { requireUser } from "@/lib/session";
import {
  addComment,
  createTicket,
  TicketError,
  updateTicket,
  type Actor,
  type FileInput,
  type TicketErrorCode,
} from "@/server/tickets/service";

export type TicketFormState = { error?: TicketErrorCode | "too_many_files" | "unknown" } | undefined;

const MAX_FILES = 3;

async function currentActor(): Promise<Actor & { plan: Parameters<typeof features>[0]; timeZone: string }> {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role, plan: me.tenant.plan, timeZone: me.tenant.timezone };
}

/** Champ datetime-local, lu dans le fuseau de la structure. */
function localDateTime(v: string, timeZone: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v);
  if (!m) return new Date(NaN);
  return fromLocal(+m[1], +m[2], +m[3], +m[4] * 60 + +m[5], timeZone);
}

const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : "";
};
const optionalId = (fd: FormData, key: string) => str(fd, key) || null;
const level = (fd: FormData, key: string): Level | undefined => {
  const n = Number(str(fd, key));
  return (LEVELS as readonly number[]).includes(n) ? (n as Level) : undefined;
};

async function readFiles(fd: FormData): Promise<FileInput[]> {
  const files = fd.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > MAX_FILES) throw new TicketError("invalid", "too_many_files");
  return Promise.all(
    files.map(async (f) => ({
      filename: f.name,
      mimeType: f.type || "application/octet-stream",
      content: Buffer.from(await f.arrayBuffer()),
    })),
  );
}

function toState(err: unknown): TicketFormState {
  if (err instanceof TicketError) {
    return { error: err.message === "too_many_files" ? "too_many_files" : err.code };
  }
  console.error(err);
  return { error: "unknown" };
}

export async function createTicketAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  const actor = await currentActor();
  const type = str(fd, "type");
  if ((type === "problem" || type === "change") && !features(actor.plan).itil) return { error: "forbidden" };
  const changeType = str(fd, "changeType");
  const risk = str(fd, "risk");
  let number: number;
  try {
    const ticket = await createTicket(actor, {
      change:
        type === "change"
          ? {
              changeType: ((CHANGE_TYPES as readonly string[]).includes(changeType) ? changeType : "") as ChangeType,
              risk: ((RISK_LEVELS as readonly string[]).includes(risk) ? risk : "") as RiskLevel,
              plannedStart: localDateTime(str(fd, "plannedStart"), actor.timeZone),
              plannedEnd: localDateTime(str(fd, "plannedEnd"), actor.timeZone),
              implementationPlan: str(fd, "implementationPlan"),
              rollbackPlan: str(fd, "rollbackPlan"),
            }
          : undefined,
      type: (TICKET_TYPES as readonly string[]).includes(type) ? (type as TicketType) : ("" as TicketType),
      title: str(fd, "title"),
      description: str(fd, "description"),
      categoryId: optionalId(fd, "categoryId"),
      urgency: level(fd, "urgency"),
      impact: level(fd, "impact"),
      teamId: optionalId(fd, "teamId"),
      assigneeId: optionalId(fd, "assigneeId"),
      requesterId: optionalId(fd, "requesterId"),
      attachments: await readFiles(fd),
      submissionKey: str(fd, "submissionKey") || undefined,
    });
    number = ticket.number;
    const assetId = str(fd, "assetId");
    if (assetId && features(actor.plan).assets) {
      // Rattachement de l'équipement : un échec ne doit pas faire perdre le ticket déjà créé.
      await linkAsset(actor, ticket.id, assetId).catch((err) => console.error(err));
    }
  } catch (err) {
    return toState(err);
  }
  redirect(`/app/tickets/${number}`);
}

export async function updateTicketAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  const actor = await currentActor();
  const status = str(fd, "status");
  const number = str(fd, "number");
  try {
    await updateTicket(actor, str(fd, "ticketId"), {
      status: (TICKET_STATUSES as readonly string[]).includes(status) ? (status as TicketStatus) : undefined,
      assigneeId: optionalId(fd, "assigneeId"),
      teamId: optionalId(fd, "teamId"),
      categoryId: optionalId(fd, "categoryId"),
      impact: level(fd, "impact"),
      urgency: level(fd, "urgency"),
    });
  } catch (err) {
    return toState(err);
  }
  redirect(`/app/tickets/${encodeURIComponent(number)}`);
}

export async function addCommentAction(_prev: TicketFormState, fd: FormData): Promise<TicketFormState> {
  const actor = await currentActor();
  const number = str(fd, "number");
  try {
    await addComment(actor, str(fd, "ticketId"), {
      body: str(fd, "body"),
      isInternal: fd.get("isInternal") === "on",
      attachments: await readFiles(fd),
    });
  } catch (err) {
    return toState(err);
  }
  // Réponse type : on compte l'utilisation et on applique son statut, relu en base (jamais celui du navigateur).
  const cannedId = str(fd, "cannedId");
  if (cannedId && isStaff(actor.role) && features(actor.plan).automation) {
    try {
      const canned = (await listCannedResponses(actor)).find((c) => c.id === cannedId);
      if (canned) {
        await countCannedUse(actor, canned.id);
        if (canned.setStatus) await updateTicket(actor, str(fd, "ticketId"), { status: canned.setStatus });
      }
    } catch (err) {
      // Le commentaire est envoyé ; un statut impossible depuis l'état actuel est simplement ignoré.
      if (!(err instanceof TicketError)) console.error(err);
    }
  }
  redirect(`/app/tickets/${encodeURIComponent(number)}`);
}
