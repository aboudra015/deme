import Link from "next/link";
import { format, type Messages } from "@/i18n/messages";
import { features } from "@/server/billing/plans";
import { statusForMembers } from "@/server/status-page";
import type { Actor } from "@/server/tickets/service";
import type { Plan } from "@/db/schema";
import { STATUS_TONE } from "./status-view";

/**
 * Incident en cours annoncé par l'équipe IT : affiché sur le tableau de bord et avant d'ouvrir un ticket,
 * pour éviter vingt tickets « Internet ne marche pas » pendant une même panne.
 */
export async function IncidentBanner({ actor, plan, t }: { actor: Actor; plan: Plan; t: Messages }) {
  if (!features(plan).statusPage) return null;
  const { active } = await statusForMembers(actor);
  if (active.length === 0) return null;
  const top = active[0];
  return (
    <div className={`mb-6 rounded-xl px-4 py-3 text-sm ${STATUS_TONE[top.effect].banner}`} role="status" data-testid="incident-banner">
      <p className="font-semibold">{format(t.status.banner, { title: top.title })}</p>
      {top.updates[0] ? <p className="mt-0.5 opacity-90">{top.updates[0].message}</p> : null}
      <Link href="/app/status" className="mt-1 inline-block font-semibold underline">
        {t.status.bannerMore}
        {active.length > 1 ? ` (${active.length})` : ""}
      </Link>
    </div>
  );
}
