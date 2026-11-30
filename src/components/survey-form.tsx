"use client";

import { startTransition, useActionState } from "react";

export type SurveyState = { error?: string; done?: number } | undefined;

const FACES = ["😞", "🙁", "😐", "🙂", "😄"];

/** Note de 1 à 5 (gros boutons faciles à toucher sur téléphone) et commentaire facultatif. */
export function SurveyForm({
  action,
  hidden,
  initial,
  t,
}: {
  action: (prev: SurveyState, fd: FormData) => Promise<SurveyState>;
  hidden: Record<string, string>;
  initial?: { rating: number | null; comment: string | null };
  t: {
    question: string;
    ratings: Record<1 | 2 | 3 | 4 | 5, string>;
    comment: string;
    submit: string;
    thanks: string;
    errors: Record<string, string>;
  };
}) {
  const [state, run, pending] = useActionState(action, undefined);
  if (state?.done) return <p role="status" className="rounded-lg bg-emerald-50 px-4 py-3 font-medium text-emerald-800" data-testid="survey-thanks">{t.thanks}</p>;
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => run(fd));
      }}
    >
      {Object.entries(hidden).map(([k, v]) => (
        <input key={k} type="hidden" name={k} value={v} />
      ))}
      <fieldset>
        <legend className="mb-2 font-medium text-slate-800">{t.question}</legend>
        <div className="grid grid-cols-5 gap-2">
          {([1, 2, 3, 4, 5] as const).map((n) => (
            <label
              key={n}
              className="flex cursor-pointer flex-col items-center gap-1 rounded-xl border border-slate-200 bg-white p-2 text-center has-[:checked]:border-teal-600 has-[:checked]:bg-teal-50"
            >
              <input type="radio" name="rating" value={n} required defaultChecked={initial?.rating === n} className="sr-only" />
              <span className="text-3xl" aria-hidden="true">
                {FACES[n - 1]}
              </span>
              <span className="text-xs text-slate-700">{t.ratings[n]}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        {t.comment}
        <textarea
          name="comment"
          rows={3}
          maxLength={2000}
          defaultValue={initial?.comment ?? ""}
          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
        />
      </label>
      {state?.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {t.errors[state.error] ?? t.errors.unknown}
        </p>
      ) : null}
      <div>
        <button type="submit" disabled={pending} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
          {pending ? "…" : t.submit}
        </button>
      </div>
    </form>
  );
}
