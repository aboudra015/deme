"use client";

import { startTransition, useActionState } from "react";
import { endpointAction, type AutomationState } from "./actions";

type T = { test: string; testOk: string; testKo: string; rotate: string; enable: string; disable: string; delete: string };

/** Boutons d'une adresse de webhook ; le résultat du test s'affiche sous les boutons. */
export function EndpointButtons({ id, active, t, errors }: { id: string; active: boolean; t: T; errors: Record<string, string> }) {
  const [state, run, pending] = useActionState<AutomationState, FormData>(endpointAction, undefined);
  const send = (op: string) => {
    const fd = new FormData();
    fd.set("id", id);
    fd.set("op", op);
    startTransition(() => run(fd));
  };
  const btn = "rounded-lg px-3 py-1.5 text-sm font-medium ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-60";
  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending} onClick={() => send("test")} className={`${btn} text-teal-800`}>
          {t.test}
        </button>
        <button type="button" disabled={pending} onClick={() => send(active ? "disable" : "enable")} className={`${btn} text-slate-700`}>
          {active ? t.disable : t.enable}
        </button>
        <button type="button" disabled={pending} onClick={() => send("rotate")} className={`${btn} text-slate-700`}>
          {t.rotate}
        </button>
        <button type="button" disabled={pending} onClick={() => send("delete")} className={`${btn} text-red-700 ring-red-200`}>
          {t.delete}
        </button>
      </div>
      {state?.info !== undefined ? (
        <p role="status" data-testid="webhook-test" className={`mt-2 text-sm font-medium ${state.ok ? "text-emerald-700" : "text-red-700"}`}>
          {(state.ok ? t.testOk : t.testKo).replace("{detail}", state.info)}
        </p>
      ) : null}
      {state?.error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {errors[state.error] ?? errors.unknown}
        </p>
      ) : null}
    </div>
  );
}
