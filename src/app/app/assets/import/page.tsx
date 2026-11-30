import { getMessages } from "@/i18n/server";
import { requireAssetsAccess } from "../guard";
import { ImportForm } from "./import-form";

export default async function ImportAssetsPage() {
  await requireAssetsAccess();
  const { t } = await getMessages();
  const a = t.assets;
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{a.importTitle}</h1>
      <p className="mt-2 text-sm text-slate-600">{a.importLead}</p>
      <p className="mt-1 text-sm text-slate-600">{a.importAgain}</p>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ImportForm a={a} />
      </div>
    </main>
  );
}
