import Link from "next/link";
import { setLocaleAction } from "@/app/actions";
import { getMessages } from "@/i18n/server";
import { LOCALES } from "@/i18n/messages";

/**
 * En-tête du site. `motion` (pages publiques seulement, avec <UIMotion />) : barre collante
 * et choix de la langue en menu déroulant. Sans `motion` (espace /app), l'en-tête reste statique.
 */
export async function SiteHeader({ children, motion = false }: { children?: React.ReactNode; motion?: boolean }) {
  const { locale, t } = await getMessages();
  const languageButtons = LOCALES.map((l) => (
    <button
      key={l}
      name="locale"
      value={l}
      aria-pressed={l === locale}
      className={`rounded px-2 py-1 uppercase ${
        l === locale ? "bg-teal-50 font-semibold text-teal-800" : "text-slate-500 hover:text-slate-800"
      }`}
    >
      {l}
    </button>
  ));
  return (
    <header className="border-b border-slate-200 bg-white" {...(motion ? { "data-um-sticky-nav": "" } : {})}>
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="text-xl font-bold tracking-tight text-teal-800">
          {t.common.appName}
        </Link>
        <div className="flex items-center gap-4 text-sm">
          {motion ? (
            <div data-um-dropdown="hover">
              <button
                type="button"
                data-um-dropdown-trigger
                aria-label={t.common.language}
                className="flex items-center gap-1 rounded px-2 py-1 font-semibold uppercase text-teal-800 hover:bg-teal-50"
              >
                {locale} <span className="um-caret text-xs" aria-hidden="true">▾</span>
              </button>
              <form
                action={setLocaleAction}
                data-um-dropdown-menu
                aria-label={t.common.language}
                className="!right-0 !left-auto flex !min-w-36 flex-col gap-0.5 rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
              >
                {LOCALES.map((l) => (
                  <button
                    key={l}
                    name="locale"
                    value={l}
                    aria-pressed={l === locale}
                    className={`rounded px-3 py-2 text-left ${
                      l === locale ? "bg-teal-50 font-semibold text-teal-800" : "text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {t.common.localeNames[l]}
                  </button>
                ))}
              </form>
              {/* Sans JavaScript, le menu ne s'ouvre pas : on garde les boutons d'origine. */}
              <noscript>
                <form action={setLocaleAction} className="flex gap-1" aria-label={t.common.language}>
                  {languageButtons}
                </form>
              </noscript>
            </div>
          ) : (
            <form action={setLocaleAction} className="flex gap-1" aria-label={t.common.language}>
              {languageButtons}
            </form>
          )}
          {children}
        </div>
      </div>
    </header>
  );
}
