import type { Level, Priority, Role, TicketStatus } from "@/db/schema";

/**
 * Matrice ITIL impact × urgence → priorité (1 = élevé, 3 = faible).
 *
 *                 urgence élevée   moyenne   faible
 * impact élevé          P1           P2        P3
 * impact moyen          P2           P3        P4
 * impact faible         P3           P4        P4
 */
const MATRIX: Record<Level, Record<Level, Priority>> = {
  1: { 1: 1, 2: 2, 3: 3 },
  2: { 1: 2, 2: 3, 3: 4 },
  3: { 1: 3, 2: 4, 3: 4 },
};

export function computePriority(impact: Level, urgency: Level): Priority {
  return MATRIX[impact][urgency];
}

/** Transitions autorisées du cycle de vie d'un ticket. */
export const TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  // La sortie normale d'« en attente d'approbation » se fait par les décisions des approbateurs (approvals.ts).
  awaiting_approval: ["cancelled"],
  new: ["assigned", "in_progress", "pending", "resolved", "cancelled"],
  assigned: ["in_progress", "pending", "resolved", "cancelled"],
  in_progress: ["pending", "resolved", "cancelled"],
  pending: ["in_progress", "resolved", "cancelled"],
  resolved: ["closed", "in_progress"],
  closed: [],
  cancelled: [],
};

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuts considérés comme « ouverts » (le ticket attend une action). */
export const OPEN_STATUSES: readonly TicketStatus[] = ["awaiting_approval", "new", "assigned", "in_progress", "pending"];

export function isStaff(role: Role): boolean {
  return role === "admin" || role === "agent";
}

/** Numéro affiché d'un ticket : #42. */
export function formatTicketNumber(n: number): string {
  return `#${n}`;
}

/** Pièces jointes : 5 Mo maximum, types courants uniquement. */
export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/zip",
  // Notes vocales et courtes vidéos (WhatsApp, téléphone).
  "audio/ogg",
  "audio/mpeg",
  "audio/mp4",
  "audio/aac",
  "audio/amr",
  "video/mp4",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
] as const;

export function isAllowedMimeType(mime: string): boolean {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}
