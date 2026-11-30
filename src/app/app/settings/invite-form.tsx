"use client";

import { startTransition, useActionState, useRef } from "react";
import { inputClass } from "@/components/ui";
import type { Role } from "@/db/schema";
import { inviteAction, type InviteState } from "./actions";

export function InviteForm({
  labels,
  roles,
  errors,
}: {
  labels: { name: string; email: string; role: string; submit: string; invited: string; link: string };
  roles: { value: Role; label: string }[];
  errors: Record<string, string>;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (prev: InviteState, fd: FormData) => {
    const res = await inviteAction(prev, fd);
    if (res?.url) ref.current?.reset();
    return res;
  }, undefined);

  return (
    <form
      ref={ref}
      className="grid gap-3 sm:grid-cols-[1fr_1fr_160px_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
    >
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        {labels.name}
        <input name="name" required minLength={2} className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        {labels.email}
        <input name="email" type="email" required className={inputClass} />
      </label>
      <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
        {labels.role}
        <select name="role" defaultValue="requester" className={inputClass}>
          {roles.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <button
        disabled={pending}
        className="rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
      >
        {pending ? "…" : labels.submit}
      </button>
      {state?.error ? (
        <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:col-span-4">
          {errors[state.error] ?? errors.unknown}
        </p>
      ) : null}
      {state?.url ? (
        <div data-testid="invite-ok" className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900 sm:col-span-4">
          <p className="font-medium">{labels.invited}</p>
          <p className="mt-1">{labels.link}</p>
          <code className="mt-1 block break-all text-xs">{state.url}</code>
        </div>
      ) : null}
    </form>
  );
}
