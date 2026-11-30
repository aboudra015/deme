"use client";

import { startTransition, useActionState } from "react";
import { inputClass } from "@/components/ui";
import type { Messages } from "@/i18n/messages";
import { saveSlaAction, type SlaState } from "./actions";

type Initial = {
  workdays: number[];
  startMinute: number;
  endMinute: number;
  maliHolidays: boolean;
  extraHolidays: string[];
  policies: { priority: 1 | 2 | 3 | 4; responseMinutes: number; resolutionMinutes: number; businessHours: boolean }[];
};

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const hours = (m: number) => String(Math.round((m / 60) * 100) / 100);

export function SlaForm({ initial, t, priorities }: { initial: Initial; t: Messages["settings"]["sla"]; priorities: Record<number, string> }) {
  const [state, action, pending] = useActionState<SlaState, FormData>(saveSlaAction, undefined);
  const cell = `${inputClass} w-24 py-1 text-sm`;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <div className="flex flex-wrap items-end gap-6">
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">{t.hours}</legend>
          <div className="flex items-center gap-2 text-sm">
            {t.from}
            <input type="time" name="start" defaultValue={hhmm(initial.startMinute)} className={`${inputClass} w-auto py-1`} />
            {t.to}
            <input type="time" name="end" defaultValue={hhmm(initial.endMinute)} className={`${inputClass} w-auto py-1`} />
          </div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium text-slate-700">{t.workdays}</legend>
          <div className="flex flex-wrap gap-3 text-sm">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <label key={d} className="flex items-center gap-1">
                <input type="checkbox" name="workdays" value={d} defaultChecked={initial.workdays.includes(d)} />
                {t.days[d as 1]}
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" name="maliHolidays" defaultChecked={initial.maliHolidays} className="mt-1" />
        {t.maliHolidays}
      </label>

      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        {t.extraHolidays}
        <textarea name="extraHolidays" rows={3} defaultValue={initial.extraHolidays.join("\n")} className={`${inputClass} font-mono text-sm`} />
        <span className="text-xs font-normal text-slate-500">{t.extraHolidaysHint}</span>
      </label>

      <div className="overflow-x-auto">
        <table className="text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="py-2 pr-4">{t.priority}</th>
              <th className="py-2 pr-4">{t.response}</th>
              <th className="py-2 pr-4">{t.resolution}</th>
              <th className="py-2">{t.businessHours}</th>
            </tr>
          </thead>
          <tbody>
            {initial.policies.map((p) => (
              <tr key={p.priority}>
                <td className="py-1.5 pr-4 font-medium">{priorities[p.priority]}</td>
                <td className="py-1.5 pr-4">
                  <input name={`response${p.priority}`} inputMode="decimal" defaultValue={hours(p.responseMinutes)} aria-label={`${t.response} P${p.priority}`} className={cell} />
                </td>
                <td className="py-1.5 pr-4">
                  <input name={`resolution${p.priority}`} inputMode="decimal" defaultValue={hours(p.resolutionMinutes)} aria-label={`${t.resolution} P${p.priority}`} className={cell} />
                </td>
                <td className="py-1.5">
                  <input type="checkbox" name={`business${p.priority}`} defaultChecked={p.businessHours} aria-label={`${t.businessHours} P${p.priority}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {state?.error ? (
        <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {t.errors[state.error]}
        </p>
      ) : null}
      {state?.saved ? <p data-testid="sla-saved" className="text-sm font-medium text-emerald-700">{t.saved}</p> : null}
      <div>
        <button disabled={pending} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
          {pending ? "…" : t.save}
        </button>
      </div>
    </form>
  );
}
