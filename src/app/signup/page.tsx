import Link from "next/link";
import { signupAction } from "@/app/actions";
import { AuthForm } from "@/components/auth-form";
import { SiteHeader } from "@/components/site-header";
import { UIMotion } from "@/components/ui-motion";
import { getMessages } from "@/i18n/server";
import { isSovereign, signupOpen } from "@/server/edition";

export default async function SignupPage() {
  const { t } = await getMessages();
  const sovereign = isSovereign();
  // Installation souveraine déjà configurée : on n'entre que sur invitation.
  if (!(await signupOpen())) {
    return (
      <>
        <SiteHeader motion />
        <main className="mx-auto w-full max-w-md flex-1 px-4 py-12" data-testid="signup-closed">
          <h1 className="text-2xl font-bold">{t.auth.closedTitle}</h1>
          <p className="mt-2 text-slate-600">{t.auth.closedLead}</p>
          <Link
            href="/login"
            className="mt-6 inline-block rounded-lg bg-teal-700 px-4 py-2 font-semibold text-white hover:bg-teal-800"
            data-um-magnetic
            data-um-hover
          >
            {t.common.login}
          </Link>
        </main>
        <UIMotion backToTopLabel={t.common.backToTop} />
      </>
    );
  }
  return (
    <>
      <SiteHeader motion />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        <h1 className="text-2xl font-bold" data-um-reveal>
          {sovereign ? t.auth.setupTitle : t.auth.signupTitle}
        </h1>
        <p className="mt-2 text-slate-600" data-um-reveal data-um-delay="80">
          {sovereign ? t.auth.setupLead : t.auth.signupLead}
        </p>
        <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6" data-um-reveal data-um-delay="160">
          <AuthForm
            action={signupAction}
            submitLabel={t.auth.submitSignup}
            errors={t.auth.errors}
            fields={[
              { name: "organization", label: t.auth.organization, autoComplete: "organization" },
              { name: "name", label: t.auth.name, autoComplete: "name" },
              { name: "email", label: t.auth.email, type: "email", autoComplete: "email" },
              { name: "password", label: t.auth.password, type: "password", autoComplete: "new-password", minLength: 8 },
            ]}
          />
        </div>
        <p className="mt-6 text-sm text-slate-600">
          {t.auth.haveAccount}{" "}
          <Link href="/login" className="font-semibold text-teal-800 hover:underline">
            {t.common.login}
          </Link>
        </p>
      </main>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </>
  );
}
