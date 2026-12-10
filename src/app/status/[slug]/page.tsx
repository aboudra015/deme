import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatusView } from "@/components/status-view";
import { UIMotion } from "@/components/ui-motion";
import { messages } from "@/i18n/messages";
import { publicStatus } from "@/server/status-page";

/** Page d'état publique d'une structure (sans connexion), dans la langue de la structure. */
export async function generateMetadata(props: PageProps<"/status/[slug]">): Promise<Metadata> {
  const data = await publicStatus((await props.params).slug);
  if (!data) return {};
  return { title: `${messages[data.tenant.locale].status.title} — ${data.tenant.name}` };
}

export default async function PublicStatusPage(props: PageProps<"/status/[slug]">) {
  const data = await publicStatus((await props.params).slug);
  if (!data) notFound();
  const t = messages[data.tenant.locale];
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-10" lang={data.tenant.locale}>
      <p className="text-sm font-semibold uppercase tracking-wide text-slate-500" data-um-reveal>
        {data.tenant.name}
      </p>
      <h1 className="mt-1 text-2xl font-bold" data-um-reveal data-um-delay="80">
        {t.status.title}
      </h1>
      <StatusView data={data} t={t} locale={data.tenant.locale} timeZone={data.tenant.timezone} />
      <p className="mt-10 text-center text-xs text-slate-400">{t.status.poweredBy}</p>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </main>
  );
}
