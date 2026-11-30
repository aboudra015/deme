import { notFound, redirect } from "next/navigation";
import { getMessages } from "@/i18n/server";
import { requireUser } from "@/lib/session";
import { features } from "@/server/billing/plans";
import { CatalogError, getServiceItem } from "@/server/catalog";
import { listMembers, listTeamsAndCategories } from "@/server/tickets/service";
import { ServiceItemForm } from "../item-form";

export default async function EditServiceItemPage(props: PageProps<"/app/catalog/manage/[id]">) {
  const me = await requireUser();
  if (me.role !== "admin" || !features(me.tenant.plan).catalog) redirect("/app");
  const { t } = await getMessages();
  const { id } = await props.params;
  const actor = { userId: me.id, tenantId: me.tenant.id, role: me.role };
  let item;
  try {
    item = await getServiceItem(actor, id);
  } catch (err) {
    if (err instanceof CatalogError) notFound();
    throw err;
  }
  const [refs, members] = await Promise.all([listTeamsAndCategories(me.tenant.id), listMembers(me.tenant.id)]);
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-bold">{item.name}</h1>
      <div className="mt-6 rounded-xl border border-slate-200 bg-white p-6">
        <ServiceItemForm t={t} item={item} refs={refs} members={members} />
      </div>
    </main>
  );
}
