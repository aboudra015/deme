import { isSovereign } from "@/server/edition";
import Link from "next/link";
import { loginAction } from "@/app/actions";
import { AuthForm } from "@/components/auth-form";
import { SiteHeader } from "@/components/site-header";
import { UIMotion } from "@/components/ui-motion";
import { getMessages } from "@/i18n/server";

export default async function LoginPage() {
  const { t } = await getMessages();
  return (
    <>
      <SiteHeader motion />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        <h1 className="text-2xl font-bold" data-um-reveal>
          {t.auth.loginTitle}
        </h1>
        <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6" data-um-reveal data-um-delay="100">
          <AuthForm
            action={loginAction}
            submitLabel={t.auth.submitLogin}
            errors={t.auth.errors}
            fields={[
              { name: "email", label: t.auth.email, type: "email", autoComplete: "email" },
              { name: "password", label: t.auth.password, type: "password", autoComplete: "current-password" },
            ]}
          />
        </div>
        {/* Installation souveraine : on entre sur invitation, pas d'essai à proposer. */}
        {isSovereign() ? null : (
          <p className="mt-6 text-sm text-slate-600">
            {t.auth.noAccount}{" "}
            <Link href="/signup" className="font-semibold text-teal-800 hover:underline">
              {t.common.startTrial}
            </Link>
          </p>
        )}
      </main>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </>
  );
}
