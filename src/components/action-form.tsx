"use client";

import { startTransition, useActionState } from "react";

/**
 * Formulaire relié à une action serveur, qui affiche l'erreur renvoyée sans effacer la saisie.
 * (Soumission via onSubmit : React ne réinitialise pas le formulaire en cas d'erreur.)
 */
type State = { error?: string } | undefined;
type Action = (prev: State, fd: FormData) => Promise<State>;

export function ActionForm({
  action,
  errors,
  submitLabel,
  children,
  className,
  submitClassName,
}: {
  /** Action serveur ; son état ne porte que le code d'erreur éventuel. */
  action: (prev: never, fd: FormData) => Promise<State>;
  errors: Record<string, string>;
  submitLabel: string;
  children: React.ReactNode;
  className?: string;
  submitClassName?: string;
}) {
  const [state, formAction, pending] = useActionState(action as Action, undefined);

  return (
    <form
      className={className ?? "flex flex-col gap-4"}
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => formAction(fd));
      }}
    >
      {children}
      {state?.error ? (
        <p role="alert" data-testid="form-error" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {errors[state.error] ?? errors.unknown}
        </p>
      ) : null}
      <div>
        <button
          type="submit"
          disabled={pending}
          className={
            submitClassName ??
            "rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800 disabled:opacity-60"
          }
        >
          {pending ? "…" : submitLabel}
        </button>
      </div>
    </form>
  );
}
