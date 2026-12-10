import type { Metadata } from "next";
import { SiteHeader } from "@/components/site-header";
import { UIMotion } from "@/components/ui-motion";
import { SurveyForm } from "@/components/survey-form";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { getSurveyByToken, SurveyError } from "@/server/satisfaction";
import { answerByTokenAction } from "../actions";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Enquête de satisfaction ouverte depuis l'email de résolution, sans connexion. */
export default async function SurveyPage(props: PageProps<"/survey/[token]">) {
  const { t } = await getMessages();
  const s = t.survey;
  const { token } = await props.params;
  let survey: Awaited<ReturnType<typeof getSurveyByToken>> | null = null;
  try {
    survey = await getSurveyByToken(decodeURIComponent(token));
  } catch (err) {
    if (!(err instanceof SurveyError)) throw err;
  }

  return (
    <>
      <SiteHeader motion />
      <main className="mx-auto w-full max-w-lg flex-1 px-4 py-10">
        <h1 className="text-2xl font-bold">{s.title}</h1>
        {!survey ? (
          <p className="mt-4 text-slate-600">{s.notFound}</p>
        ) : (
          <>
            <p className="mt-2 text-slate-600">{format(s.lead, { tenant: survey.tenantName, number: survey.number, title: survey.title })}</p>
            {survey.expired ? (
              <p className="mt-6 text-slate-600">{s.expired}</p>
            ) : (
              <div className="mt-6 rounded-xl border border-slate-200 bg-white p-5" data-um-reveal>
                {survey.rating ? (
                  <p className="mb-4 text-sm text-slate-600">
                    {format(s.yourRating, { rating: survey.rating })} {s.change}
                  </p>
                ) : null}
                <SurveyForm action={answerByTokenAction} hidden={{ token: decodeURIComponent(token) }} initial={survey} t={s} />
              </div>
            )}
          </>
        )}
      </main>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </>
  );
}
