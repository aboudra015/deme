import type { Priority, TicketStatus } from "@/db/schema";

export const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20";

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
      {label}
      {children}
      {hint ? <span className="text-xs font-normal text-slate-500">{hint}</span> : null}
    </label>
  );
}

const STATUS_STYLES: Record<TicketStatus, string> = {
  awaiting_approval: "bg-purple-50 text-purple-800 ring-purple-200",
  new: "bg-sky-50 text-sky-800 ring-sky-200",
  assigned: "bg-indigo-50 text-indigo-800 ring-indigo-200",
  in_progress: "bg-amber-50 text-amber-800 ring-amber-200",
  pending: "bg-slate-100 text-slate-700 ring-slate-300",
  resolved: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  closed: "bg-slate-100 text-slate-500 ring-slate-200",
  cancelled: "bg-slate-100 text-slate-500 ring-slate-200",
};

export function StatusBadge({ status, label }: { status: TicketStatus; label: string }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_STYLES[status]}`}>
      {label}
    </span>
  );
}

const PRIORITY_STYLES: Record<Priority, string> = {
  1: "bg-red-600 text-white",
  2: "bg-orange-100 text-orange-800",
  3: "bg-slate-100 text-slate-700",
  4: "bg-slate-50 text-slate-500",
};

export function PriorityBadge({ priority, label }: { priority: Priority; label: string }) {
  return (
    <span className={`inline-flex whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-semibold ${PRIORITY_STYLES[priority]}`}>
      {label}
    </span>
  );
}

export function formatDate(d: Date, locale: string, timeZone = "Africa/Bamako") {
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone,
  }).format(d);
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} Ko`;
  return `${(bytes / 1024 / 1024).toFixed(1)} Mo`;
}

/** Heure de la requête (les composants serveur sont rendus à chaque requête). */
export const currentTime = () => new Date();

/** Durée lisible : « 45 min », « 2 h 15 », « 3 j ». */
export function formatDuration(ms: number) {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours} h ${String(rest).padStart(2, "0")}` : `${hours} h`;
  }
  return `${Math.round(hours / 24)} j`;
}

export type SlaFields = {
  status: TicketStatus;
  firstResponseAt: Date | null;
  responseDueAt: Date | null;
  resolutionDueAt: Date | null;
  slaPausedAt: Date | null;
  responseBreachedAt: Date | null;
  resolutionBreachedAt: Date | null;
};

/** Prochaine échéance d'un ticket actif : « reste 2 h », « en retard », « en pause ». */
export function SlaBadge({
  ticket,
  labels,
  now = currentTime(),
}: {
  ticket: SlaFields;
  labels: { paused: string; left: string; overdue: string };
  now?: Date;
}) {
  if (ticket.status === "closed" || ticket.status === "cancelled" || ticket.status === "resolved") return null;
  if (ticket.slaPausedAt || ticket.status === "pending") {
    return <span className="whitespace-nowrap text-xs text-slate-500">⏸ {labels.paused}</span>;
  }
  const due = ticket.firstResponseAt ? ticket.resolutionDueAt : ticket.responseDueAt;
  if (!due) return null;
  const left = due.getTime() - now.getTime();
  const breached =
    left <= 0 || Boolean(ticket.resolutionBreachedAt) || (!ticket.firstResponseAt && Boolean(ticket.responseBreachedAt));
  if (breached) {
    return (
      <span className="whitespace-nowrap rounded bg-red-50 px-1.5 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">
        ⛔ {labels.overdue}
      </span>
    );
  }
  const soon = left < 60 * 60_000;
  return (
    <span className={`whitespace-nowrap text-xs ${soon ? "font-semibold text-amber-700" : "text-slate-600"}`}>
      {soon ? "⚠ " : ""}
      {labels.left.replace("{d}", formatDuration(left))}
    </span>
  );
}
