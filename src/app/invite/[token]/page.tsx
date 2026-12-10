import { ActionForm } from "@/components/action-form";
import { SiteHeader } from "@/components/site-header";
import { UIMotion } from "@/components/ui-motion";
import { inputClass } from "@/components/ui";
import { format } from "@/i18n/messages";
import { getMessages } from "@/i18n/server";
import { findInvitation } from "@/server/members";
import { acceptInviteAction } from "./actions";

export default async function InvitePage(props: PageProps<"/invite/[token]">) {
  const { token } = await props.params;
  const { t } = await getMessages();
  const found = await findInvitation(token);

  return (
    <>
      <SiteHeader motion />
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-12">
        {!found ? (
          <p role="alert" className="rounded-xl bg-amber-50 p-5 text-amber-900">
            {t.invite.invalid}
          </p>
        ) : (
          <>
            <h1 className="text-2xl font-bold">{format(t.invite.title, { tenant: found.tenantName })}</h1>
            <p className="mt-2 text-slate-600">{format(t.invite.lead, { email: found.invitation.email })}</p>
            <div className="mt-8 rounded-xl border border-slate-200 bg-white p-6" data-um-reveal>
              <ActionForm action={acceptInviteAction} errors={t.settings.errors} submitLabel={t.invite.submit}>
                <input type="hidden" name="token" value={token} />
                <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                  {t.auth.name}
                  <input name="name" required minLength={2} defaultValue={found.invitation.name} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
                  {t.auth.password}
                  <input name="password" type="password" required minLength={8} autoComplete="new-password" className={inputClass} />
                </label>
              </ActionForm>
            </div>
          </>
        )}
      </main>
      <UIMotion backToTopLabel={t.common.backToTop} />
    </>
  );
}
