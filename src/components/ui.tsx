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
