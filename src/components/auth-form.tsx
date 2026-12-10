"use client";

import { useActionState } from "react";
import type { FormState } from "@/app/actions";

type Field = {
  name: string;
  label: string;
  type?: string;
  autoComplete?: string;
  minLength?: number;
};

export function AuthForm({
  action,
  fields,
  submitLabel,
  errors,
}: {
  action: (prev: FormState, formData: FormData) => Promise<FormState>;
  fields: Field[];
  submitLabel: string;
  errors: Record<string, string>;
}) {
  const [state, formAction, pending] = useActionState(action, undefined);

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {fields.map((f) => (
        <label key={f.name} className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          {f.label}
          <input
            name={f.name}
            type={f.type ?? "text"}
            autoComplete={f.autoComplete}
            minLength={f.minLength}
            defaultValue={f.type === "password" ? undefined : state?.values?.[f.name]}
            required
            className="rounded-lg border border-slate-300 px-3 py-2 text-base font-normal text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
          />
        </label>
      ))}
      {state?.error ? (
        <p role="alert" aria-live="polite" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {errors[state.error] ?? errors.unknown}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="rounded-lg bg-teal-700 px-4 py-2.5 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
        data-um-hover
      >
        {pending ? "…" : submitLabel}
      </button>
    </form>
  );
}
