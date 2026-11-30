"use server";

import { requireUser } from "@/lib/session";
import { answerSurveyByToken, answerSurveyForTicket, SurveyError } from "@/server/satisfaction";
import type { SurveyState } from "@/components/survey-form";

function fail(err: unknown): SurveyState {
  if (err instanceof SurveyError) return { error: err.code };
  console.error(err);
  return { error: "unknown" };
}

/** Réponse depuis le lien de l'email : pas de session, le jeton fait foi (il désigne la structure et l'enquête). */
export async function answerByTokenAction(_prev: SurveyState, fd: FormData): Promise<SurveyState> {
  const rating = Number(fd.get("rating"));
  try {
    await answerSurveyByToken(String(fd.get("token") ?? ""), rating, String(fd.get("comment") ?? ""));
    return { done: rating };
  } catch (err) {
    return fail(err);
  }
}

/** Réponse du demandeur connecté, depuis la page de son ticket. */
export async function answerOnTicketAction(_prev: SurveyState, fd: FormData): Promise<SurveyState> {
  const me = await requireUser();
  const rating = Number(fd.get("rating"));
  try {
    await answerSurveyForTicket({ userId: me.id, tenantId: me.tenant.id, role: me.role }, String(fd.get("ticketId") ?? ""), rating, String(fd.get("comment") ?? ""));
    return { done: rating };
  } catch (err) {
    return fail(err);
  }
}
