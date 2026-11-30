"use client";

import Link from "next/link";
import { startTransition, useActionState } from "react";
import { Field, inputClass } from "@/components/ui";
import { format, type Messages } from "@/i18n/messages";
import { GLPI_KINDS } from "@/server/glpi-kinds";
import { importAction, type ImportState } from "../actions";

type A = Messages["assets"];

export function ImportForm({ a }: { a: A }) {
  const [state, run, pending] = useActionState<ImportState, FormData>(importAction, undefined);
  const r = state?.report;
  return (
    <>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => run(fd));
        }}
      >
        <Field label={a.importKind}>
          <select name="kind" defaultValue="computer" className={inputClass}>
            {GLPI_KINDS.map((k) => (
              <option key={k} value={k}>
                {a.kinds_glpi[k]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={a.importFile}>
          <input type="file" name="file" accept=".csv,text/csv" required className="text-sm" />
        </Field>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="dryRun" defaultChecked />
          {a.dryRun}
        </label>
        {state?.error ? (
          <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {a.errors[state.error] ?? a.errors.unknown}
          </p>
        ) : null}
        <div>
          <button type="submit" disabled={pending} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
            {pending ? "…" : a.importRun}
          </button>
        </div>
      </form>

      {r ? (
        <section
          data-testid="import-report"
          className={`mt-6 rounded-xl border p-5 ${r.dryRun ? "border-sky-200 bg-sky-50" : "border-emerald-200 bg-emerald-50"}`}
        >
          <h2 className="font-semibold">{r.dryRun ? a.report.titleDry : a.report.title}</h2>
          <ul className="mt-2 text-sm">
            <li>{format(r.dryRun ? a.report.createdDry : a.report.created, { n: r.created })}</li>
            <li>{format(r.dryRun ? a.report.updatedDry : a.report.updated, { n: r.updated })}</li>
            {r.errors.length ? <li className="text-amber-800">{format(a.report.errors, { n: r.errors.length })}</li> : null}
          </ul>
          {r.errors.length ? (
            <ul className="mt-2 max-h-40 overflow-y-auto text-xs text-slate-600">
              {r.errors.slice(0, 50).map((e) => (
                <li key={e.line}>
                  {format(a.report.line, { line: e.line })} : {a.report.reasons[e.reason]}
                </li>
              ))}
            </ul>
          ) : null}
          {r.unmatchedUsers.length ? (
            <p className="mt-3 text-sm text-slate-700">
              {a.report.unmatched} {r.unmatchedUsers.join(", ")}
            </p>
          ) : null}
          {!r.dryRun ? (
            <Link href="/app/assets" className="mt-3 inline-block text-sm font-semibold text-teal-800 hover:underline">
              {a.report.seeAssets} →
            </Link>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
