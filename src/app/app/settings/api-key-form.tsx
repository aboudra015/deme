"use client";

import { startTransition, useActionState } from "react";
import { createKeyAction, type KeyState } from "./sprint9-actions";

type T = {
  name: string;
  nameHint: string;
  scope: string;
  scopes: { read: string; write: string };
  create: string;
  shown: string;
  errors: Record<string, string>;
};

/** Création d'une clé d'API ; la clé complète s'affiche une seule fois, à copier tout de suite. */
export function ApiKeyForm({ t }: { t: T }) {
  const [state, run, pending] = useActionState<KeyState, FormData>(createKeyAction, undefined);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => run(fd));
        e.currentTarget.reset();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          {t.name}
          <input
            name="name"
            required
            minLength={2}
            maxLength={80}
            placeholder={t.nameHint}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20"
          />
        </label>
        <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
          {t.scope}
          <select
            name="scope"
            defaultValue="read"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 outline-none focus:border-teal-600"
          >
            <option value="read">{t.scopes.read}</option>
            <option value="write">{t.scopes.write}</option>
          </select>
        </label>
        <button type="submit" disabled={pending} className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60">
          {pending ? "…" : t.create}
        </button>
      </div>
      {state?.error ? (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {t.errors[state.error] ?? t.errors.unknown}
        </p>
      ) : null}
      {state?.key ? (
        <div className="rounded-lg bg-amber-50 p-3" data-testid="api-key-shown">
          <p className="text-sm font-medium text-amber-900">{t.shown}</p>
          <code className="mt-1 block break-all rounded bg-white px-2 py-1 font-mono text-sm text-slate-900 select-all">{state.key}</code>
        </div>
      ) : null}
    </form>
  );
}
