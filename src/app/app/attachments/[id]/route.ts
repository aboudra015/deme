import { requireUser } from "@/lib/session";
import { getAttachment, TicketError } from "@/server/tickets/service";

/** Téléchargement d'une pièce jointe : mêmes droits que la lecture du ticket. */
export async function GET(_req: Request, ctx: RouteContext<"/app/attachments/[id]">) {
  const me = await requireUser();
  const { id } = await ctx.params;
  try {
    const file = await getAttachment({ userId: me.id, tenantId: me.tenant.id, role: me.role }, id);
    return new Response(new Uint8Array(file.content), {
      headers: {
        "content-type": file.mimeType,
        "content-length": String(file.size),
        "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof TicketError) return new Response("Introuvable", { status: 404 });
    throw err;
  }
}
