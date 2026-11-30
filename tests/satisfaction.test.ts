import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { satisfactionSurveys, tenants, user } from "@/db/schema";
import { sentMails } from "@/server/mail/mailer";
import {
  answerSurveyByToken,
  answerSurveyForTicket,
  getSurveyByToken,
  satisfactionStats,
  surveyForTicket,
  SurveyError,
} from "@/server/satisfaction";
import { addComment, createTicket, updateTicket } from "@/server/tickets/service";
import { sentWhatsApp } from "@/server/whatsapp/client";
import { processInboundWhatsApp } from "@/server/whatsapp/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;

beforeAll(async () => {
  s = await makeTenant("CSAT");
  other = await makeTenant("Autre CSAT");
});
beforeEach(() => {
  sentMails.length = 0;
  sentWhatsApp.length = 0;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

/** Résout un ticket du demandeur et renvoie le jeton du lien de l'email de résolution. */
async function resolve(title = "Imprimante bloquée") {
  const t = await createTicket(s.requester, { type: "incident", title });
  await updateTicket(s.agent, t.id, { assigneeId: s.agent.userId });
  await updateTicket(s.agent, t.id, { status: "resolved" });
  const mail = sentMails.find((m) => m.subject.includes(`[#${t.number}]`) && m.subject.includes("résolue"));
  const token = mail?.text.match(/\/survey\/([^\s]+)/)?.[1];
  return { t, token };
}

describe("enquête de satisfaction", () => {
  it("joint un lien à l'email de résolution ; la réponse se fait sans connexion", async () => {
    const { t, token } = await resolve();
    expect(token).toMatch(new RegExp(`^${s.tenantId}\\.`));
    const survey = await getSurveyByToken(token!);
    expect(survey).toMatchObject({ number: t.number, title: "Imprimante bloquée", rating: null, expired: false });

    await answerSurveyByToken(token!, 5, "Rapide et efficace");
    expect(await surveyForTicket(s.requester, t.id)).toMatchObject({ rating: 5, comment: "Rapide et efficace" });
    await expect(answerSurveyByToken(token!, 6)).rejects.toThrow(SurveyError);
    await expect(answerSurveyByToken(`${s.tenantId}.faux-jeton-faux-jeton-faux`, 3)).rejects.toThrow(SurveyError);
    // Le jeton d'une structure ne s'ouvre pas avec l'identifiant d'une autre.
    await expect(getSurveyByToken(token!.replace(s.tenantId, other.tenantId))).rejects.toThrow(SurveyError);
  });

  it("une réouverture puis une nouvelle résolution ne réinterroge pas un demandeur qui a déjà répondu", async () => {
    const { t, token } = await resolve("Messagerie lente");
    await answerSurveyForTicket(s.requester, t.id, 2, "Trop long");
    await addComment(s.requester, t.id, { body: "Ça recommence" }); // rouvre le ticket
    sentMails.length = 0;
    await updateTicket(s.agent, t.id, { status: "resolved" });
    const mail = sentMails.find((m) => m.subject.includes(`[#${t.number}]`));
    expect(mail?.text).not.toContain("/survey/");
    expect(token).toBeTruthy();
  });

  it("n'interroge pas un agent ni une structure qui a désactivé les enquêtes", async () => {
    const own = await createTicket(s.agent, { type: "incident", title: "Ticket ouvert par un agent pour lui-même" });
    await updateTicket(s.agent, own.id, { status: "resolved" });
    expect(sentMails.some((m) => m.text.includes("/survey/"))).toBe(false);

    await getDb().update(tenants).set({ csatEnabled: false }).where(eq(tenants.id, s.tenantId));
    const { token } = await resolve("Écran noir");
    expect(token).toBeUndefined();
    await getDb().update(tenants).set({ csatEnabled: true }).where(eq(tenants.id, s.tenantId));
  });

  it("accepte une note par WhatsApp (« 4 très bien ») sans créer de ticket", async () => {
    await getDb().update(user).set({ phone: "22371234567" }).where(eq(user.id, s.requester.userId));
    const { t } = await resolve("Wi-Fi capricieux");
    const wa = sentWhatsApp.find((m) => m.kind === "template" || m.kind === "text");
    expect(wa).toBeTruthy(); // la résolution part aussi sur WhatsApp (modèle hors fenêtre de 24 h)
    const r = await processInboundWhatsApp({
      id: `wamid.csat-${crypto.randomUUID()}`,
      from: "22371234567",
      name: "Sow",
      type: "text",
      text: "4 très bien",
    });
    expect(r.status).toBe("rated");
    expect(await surveyForTicket(s.requester, t.id)).toMatchObject({ rating: 4, comment: "très bien" });
    const [row] = await withTenant(s.tenantId, (tx) => tx.select().from(satisfactionSurveys).where(eq(satisfactionSurveys.ticketId, t.id)));
    expect(row.answeredVia).toBe("whatsapp");
    // Plus d'enquête en attente : « 5 » redevient un message ordinaire (nouveau ticket).
    const again = await processInboundWhatsApp({ id: `wamid.csat-${crypto.randomUUID()}`, from: "22371234567", name: "Sow", type: "text", text: "5" });
    expect(again.status).toBe("created");
  });

  it("calcule le CSAT, la répartition et la satisfaction par agent", async () => {
    const from = new Date(Date.now() - 3600_000);
    const to = new Date(Date.now() + 3600_000);
    const stats = await satisfactionStats(s.agent, from, to);
    // Notes : 5 (lien), 2 (ticket), 4 (WhatsApp).
    expect(stats.answered).toBe(3);
    expect(stats.distribution).toEqual([0, 1, 0, 1, 1]);
    expect(stats.csat).toBe(67);
    expect(stats.average).toBeCloseTo(3.67, 2);
    expect(stats.byAgent[0]).toMatchObject({ name: "Agent Diarra", answered: 3 });
    expect(stats.comments.map((c) => c.comment)).toEqual(expect.arrayContaining(["Rapide et efficace", "Trop long"]));
    await expect(satisfactionStats(s.requester, from, to)).rejects.toThrow(SurveyError);
  });
});
