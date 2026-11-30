import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { tenants, user } from "@/db/schema";
import {
  cleanSubject,
  parsePostmark,
  processInboundEmail,
  stripQuotedReply,
  type InboundEmail,
} from "@/server/inbound-email";
import { sentMails, supportAddress } from "@/server/mail/mailer";
import { addComment, createTicket, getTicket, updateTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let slug: string;
let requesterEmail: string;

beforeAll(async () => {
  process.env.INBOUND_EMAIL_ADDRESS = "abc123@inbound.postmarkapp.com";
  s = await makeTenant("Mairie de Kati");
  other = await makeTenant("Autre");
  [{ slug }] = await getDb().select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, s.tenantId));
  [{ email: requesterEmail }] = await getDb().select({ email: user.email }).from(user).where(eq(user.id, s.requester.userId));
});
beforeEach(() => {
  sentMails.length = 0;
});
afterAll(async () => {
  delete process.env.INBOUND_EMAIL_ADDRESS;
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

const inbound = (over: Partial<InboundEmail>): InboundEmail => ({
  from: { email: requesterEmail, name: "Demandeur" },
  recipients: [`abc123+${slug}@inbound.postmarkapp.com`],
  subject: "Sujet",
  text: "Texte",
  attachments: [],
  ...over,
});

describe("notifications sortantes", () => {
  it("confirme la création au demandeur, avec [#n] dans le sujet et l'adresse de support en réponse", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Scanner en panne" });
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0]).toMatchObject({ to: requesterEmail, replyTo: supportAddress(slug) });
    expect(sentMails[0].subject).toBe(`[#${t.number}] Demande enregistrée : Scanner en panne`);
  });

  it("prévient l'agent affecté, le demandeur à chaque réponse publique et à la résolution — jamais pour une note interne", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Onduleur bipe" });
    sentMails.length = 0;
    await updateTicket(s.admin, t.id, { assigneeId: s.agent.userId });
    expect(sentMails.map((m) => m.subject)).toEqual([`[#${t.number}] Ticket affecté : Onduleur bipe`]);

    sentMails.length = 0;
    await addComment(s.agent, t.id, { body: "Note pour l'équipe", isInternal: true });
    expect(sentMails).toHaveLength(0);

    await addComment(s.agent, t.id, { body: "Batterie à changer, je passe demain." });
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0].to).toBe(requesterEmail);
    expect(sentMails[0].text).toContain("Batterie à changer");

    sentMails.length = 0;
    await addComment(s.requester, t.id, { body: "Merci !" });
    expect(sentMails.map((m) => m.subject)).toEqual([`[#${t.number}] Message du demandeur : Onduleur bipe`]);

    sentMails.length = 0;
    await updateTicket(s.agent, t.id, { status: "resolved" });
    expect(sentMails.map((m) => m.subject)).toEqual([`[#${t.number}] Demande résolue : Onduleur bipe`]);
  });

  it("n'envoie rien à l'agent qui s'affecte lui-même un ticket", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Auto-affectation" });
    sentMails.length = 0;
    await updateTicket(s.agent, t.id, { assigneeId: s.agent.userId });
    expect(sentMails).toHaveLength(0);
  });
});

describe("réception d'emails", () => {
  it("crée un ticket au canal email, avec ses pièces jointes acceptables", async () => {
    const res = await processInboundEmail(
      inbound({
        subject: "Fwd: Plus d'accès au logiciel de paie",
        text: "Bonjour, depuis ce matin…",
        attachments: [
          { filename: "erreur.png", mimeType: "image/png", content: Buffer.from("png") },
          { filename: "virus.exe", mimeType: "application/x-msdownload", content: Buffer.from("MZ") },
        ],
      }),
    );
    expect(res.status).toBe("created");
    if (res.status !== "created") return;
    const { ticket, attachments } = await getTicket(s.agent, res.ticketNumber);
    expect(ticket).toMatchObject({ title: "Plus d'accès au logiciel de paie", channel: "email", requesterId: s.requester.userId });
    expect(attachments.map((a) => a.filename)).toEqual(["erreur.png"]);
  });

  it("rattache une réponse [#n] au ticket, sans le texte cité, et rouvre un ticket résolu", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Wi-Fi salle du conseil" });
    await updateTicket(s.agent, t.id, { status: "resolved" });
    const res = await processInboundEmail(
      inbound({
        subject: `RE: [#${t.number}] Demande résolue : Wi-Fi salle du conseil`,
        text: "Toujours pas de connexion.\n\nLe lun. 30 nov. 2026, Demè a écrit :\n> Votre demande est résolue",
      }),
    );
    expect(res).toEqual({ status: "commented", ticketNumber: t.number });
    const { ticket, timeline } = await getTicket(s.agent, t.number);
    expect(ticket.status).toBe("in_progress");
    const last = timeline.filter((i) => i.kind === "comment").at(-1);
    expect(last && last.kind === "comment" ? last.body : "").toBe("Toujours pas de connexion.");
  });

  it("un expéditeur inconnu devient un contact de la structure", async () => {
    const stranger = `nouveau-${crypto.randomUUID()}@mairie-kati.ml`;
    const res = await processInboundEmail(inbound({ from: { email: stranger, name: "Oumou Sangaré" }, subject: "Badge perdu" }));
    expect(res.status).toBe("created");
    const [u] = await getDb().select().from(user).where(eq(user.email, stranger));
    expect(u).toMatchObject({ tenantId: s.tenantId, role: "requester", name: "Oumou Sangaré" });
  });

  it("ne rattache pas une réponse au ticket d'un autre demandeur : crée un nouveau ticket", async () => {
    const t = await createTicket(s.otherRequester, { type: "incident", title: "Ticket du voisin" });
    const res = await processInboundEmail(inbound({ subject: `Re: [#${t.number}] Ticket du voisin`, text: "Je m'invite" }));
    expect(res.status).toBe("created");
  });

  it("ignore les structures inconnues, les réponses automatiques et les membres d'une autre structure", async () => {
    expect(await processInboundEmail(inbound({ recipients: ["abc123+inconnue@inbound.postmarkapp.com"] }))).toEqual({
      status: "ignored",
      reason: "unknown_tenant",
    });
    expect(await processInboundEmail(inbound({ autoSubmitted: true }))).toEqual({ status: "ignored", reason: "auto_reply" });
    const [theirs] = await getDb().select().from(user).where(eq(user.id, other.agent.userId));
    expect(await processInboundEmail(inbound({ from: { email: theirs.email, name: "X" } }))).toEqual({
      status: "ignored",
      reason: "sender_other_tenant",
    });
  });
});

describe("outils de parsing", () => {
  it("lit le format Postmark Inbound", () => {
    const m = parsePostmark({
      FromFull: { Email: "Awa@Exemple.ML", Name: "Awa" },
      ToFull: [{ Email: "abc123+demo@inbound.postmarkapp.com", MailboxHash: "demo" }],
      Subject: "Test",
      TextBody: "Bonjour",
      StrippedTextReply: "Bonjour",
      Headers: [{ Name: "Auto-Submitted", Value: "auto-replied" }],
      Attachments: [{ Name: "a.pdf", Content: Buffer.from("x").toString("base64"), ContentType: "application/pdf" }],
    });
    expect(m.from.email).toBe("awa@exemple.ml");
    expect(m.mailboxHash).toBe("demo");
    expect(m.autoSubmitted).toBe(true);
    expect(m.attachments[0].content.toString()).toBe("x");
  });

  it("nettoie sujets et réponses citées", () => {
    expect(cleanSubject("RE: TR: [#12] Imprimante")).toBe("Imprimante");
    expect(stripQuotedReply("Merci\n\nOn Mon, Dec 1, 2026 at 9:00 Demè wrote:\n> texte")).toBe("Merci");
    expect(stripQuotedReply("Ok\n> cité\nsuite")).toBe("Ok\nsuite");
  });
});
