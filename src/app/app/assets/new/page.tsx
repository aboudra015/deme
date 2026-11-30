import { getMessages } from "@/i18n/server";
import { listMembers } from "@/server/tickets/service";
import { AssetForm } from "../asset-ui";
import { requireAssetsAccess } from "../guard";

export default async function NewAssetPage() {
  const { me } = await requireAssetsAccess();
  const { t } = await getMessages();
  const members = await listMembers(me.tenant.id);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{t.assets.newAsset}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <AssetForm t={t} members={members} />
      </div>
    </main>
  );
}
