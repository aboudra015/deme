import Link from "next/link";
import { setLocaleAction } from "@/app/actions";
import { getMessages } from "@/i18n/server";
import { LOCALES } from "@/i18n/messages";

export async function SiteHeader({ children }: { children?: React.ReactNode }) {
  const { locale, t } = await getMessages();
  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-3">
        <Link href="/" className="text-xl font-bold tracking-tight text-teal-800">
          {t.common.appName}
        </Link>
        <div className="flex items-center gap-4 text-sm">
          <form action={setLocaleAction} className="flex gap-1" aria-label={t.common.language}>
            {LOCALES.map((l) => (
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
            ))}
          </form>
          {children}
        </div>
      </div>
    </header>
  );
}
