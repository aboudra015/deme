/** Squelette léger affiché pendant le chargement d'une page (et hors ligne, en attendant le réseau). */
export default function Loading() {
  return (
    <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8" aria-busy="true">
      <div className="h-7 w-48 animate-pulse rounded bg-slate-200" />
      <div className="mt-6 h-32 animate-pulse rounded-xl bg-slate-200/70" />
      <div className="mt-4 h-32 animate-pulse rounded-xl bg-slate-200/70" />
    </main>
  );
}
