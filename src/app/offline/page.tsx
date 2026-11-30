import { messages } from "@/i18n/messages";

/**
 * Page de secours affichée par le service worker quand le réseau est coupé.
 * Statique et bilingue : elle est mise en cache une fois, quelle que soit la langue choisie.
 */
export const dynamic = "force-static";

export default function OfflinePage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-8 px-6 py-12">
      <p className="text-2xl font-bold text-teal-800">{messages.fr.common.appName}</p>
      {(["fr", "en"] as const).map((l) => {
        const o = messages[l].offline;
        return (
          <section key={l} lang={l}>
            <h1 className="text-xl font-bold">{o.title}</h1>
            <p className="mt-2 text-slate-600">{o.lead}</p>
            <p className="mt-2 text-sm text-slate-600">{o.whatsapp}</p>
          </section>
        );
      })}
      <a href="/app" className="self-start rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800">
        {messages.fr.offline.retry} / {messages.en.offline.retry}
      </a>
    </main>
  );
}
