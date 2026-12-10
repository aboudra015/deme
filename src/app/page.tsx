import { redirect } from "next/navigation";
import { isSovereign, signupOpen } from "@/server/edition";
import Link from "next/link";
import { SiteHeader } from "@/components/site-header";
import { UIMotion } from "@/components/ui-motion";
import { getMessages } from "@/i18n/server";

export default async function HomePage() {
  // Installation souveraine : pas de page commerciale, on va droit à la connexion (ou à l'installation).
  if (isSovereign()) redirect((await signupOpen()) ? "/signup" : "/login");
  const { t } = await getMessages();
  return (
    <>
      <SiteHeader motion>
        <Link href="/login" className="font-medium text-slate-700 hover:text-teal-800" data-um-hover>
          {t.common.login}
        </Link>
      </SiteHeader>
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-16">
        <section className="max-w-2xl">
          <p className="text-sm font-semibold uppercase tracking-wide text-teal-700" data-um-reveal>{t.common.tagline}</p>
          <h1 className="mt-3 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl" data-um-reveal data-um-delay="80">{t.home.headline}</h1>
          <p className="mt-5 text-lg text-slate-600" data-um-reveal data-um-delay="160">{t.home.lead}</p>
          <div className="mt-8 flex flex-wrap items-center gap-4" data-um-reveal data-um-delay="240">
            <Link
              href="/signup"
              className="inline-block rounded-lg bg-teal-700 px-5 py-3 font-semibold text-white hover:bg-teal-800"
              data-um-magnetic
              data-um-hover
            >
              {t.common.startTrial}
            </Link>
            <span className="text-sm text-slate-500">{t.home.noCard}</span>
          </div>
        </section>
        <section className="mt-16 grid gap-6 sm:grid-cols-3" data-um-stagger="100">
          {t.home.features.map((f) => (
            <div
              key={f.title}
              className="rounded-xl border border-slate-200 bg-white p-5"
              data-um-tilt="6"
              data-um-spotlight
              data-um-reveal
            >
              <h2 className="font-semibold text-slate-900">{f.title}</h2>
              <p className="mt-2 text-sm text-slate-600">{f.text}</p>
            </div>
          ))}
        </section>
      </main>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </>
  );
}
