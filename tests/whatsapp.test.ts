import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { ticketAttachments, ticketComments, tickets, tenants, user, whatsappMessages } from "@/db/schema";
import { addComment, createTicket, updateTicket } from "@/server/tickets/service";
import { fakeMedia, sentWhatsApp, verifyMetaSignature } from "@/server/whatsapp/client";
import {
  normalizePhone,
  parseWebhook,
  processInboundWhatsApp,
  removePhone,
  setWhatsappNotify,
  startPhoneVerification,
  whatsappProfile,
  WhatsAppError,
  type InboundWhatsApp,
} from "@/server/whatsapp/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
const PHONE = "22376112233";
const AGENT_PHONE = "22366445566";
let n = 0;
const msg = (over: Partial<InboundWhatsApp> = {}): InboundWhatsApp => ({
  id: `wamid.test-${++n}-${crypto.randomUUID()}`,
  from: PHONE,
  name: "Demandeur Sow",
  type: "text",
  text: "Bonjour",
  ...over,
});
const lastSent = () => sentWhatsApp[sentWhatsApp.length - 1];
const ticketByNumber = async (tenantId: string, number: number) =>
  (await withTenant(tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.number, number))))[0];

/** Relie le numéro comme le ferait la personne : code affiché dans Demè, envoyé depuis WhatsApp. */
async function link(actor: T["requester"], phone: string) {
  const { code } = await startPhoneVerification(actor, `+${phone}`);
  const r = await processInboundWhatsApp(msg({ from: phone, text: `Mon code : ${code.toLowerCase()}` }));
  expect(r.status).toBe("verified");
}

beforeAll(async () => {
  s = await makeTenant("WhatsApp");
  other = await makeTenant("Autre WhatsApp");
  await getDb().update(tenants).set({ plan: "essentiel" }).where(eq(tenants.id, s.tenantId));
  await getDb().update(tenants).set({ plan: "free" }).where(eq(tenants.id, other.tenantId));
});
beforeEach(() => {
  sentWhatsApp.length = 0;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("numéro WhatsApp : vérification", () => {
  it("normalise les numéros internationaux", () => {
    expect(normalizePhone("+223 76 11 22 33")).toBe("22376112233");
    expect(normalizePhone("00223-76-11-22-33")).toBe("22376112233");
    expect(normalizePhone("76112233")).toBeNull(); // indicatif obligatoire
    expect(normalizePhone("abc")).toBeNull();
  });

  it("relie le numéro seulement si le code arrive depuis ce numéro", async () => {
    const { code } = await startPhoneVerification(s.requester, "+223 76 11 22 33");
    expect(code).toMatch(/^DEME-[A-Z0-9]{6}$/);
    expect((await whatsappProfile(s.requester)).pending?.phone).toBe(PHONE);

    // Bon code, mauvais numéro : refusé (on ne peut pas relier le WhatsApp de quelqu'un d'autre).
    expect((await processInboundWhatsApp(msg({ from: "22370000001", text: code }))).status).toBe("code_invalid");
    expect((await whatsappProfile(s.requester)).phone).toBeNull();

    expect((await processInboundWhatsApp(msg({ text: code }))).status).toBe("verified");
    const profile = await whatsappProfile(s.requester);
    expect(profile).toMatchObject({ phone: PHONE, pending: null, notify: true });
    expect(lastSent()).toMatchObject({ kind: "text", to: PHONE });
    expect((lastSent() as { text: string }).text).toContain("WhatsApp");

    // Le code ne sert qu'une fois.
    expect((await processInboundWhatsApp(msg({ text: code }))).status).toBe("code_invalid");
  });

  it("refuse un numéro déjà relié à un autre compte", async () => {
    await expect(startPhoneVerification(s.otherRequester, PHONE)).rejects.toThrow(WhatsAppError);
    await expect(startPhoneVerification(s.otherRequester, "123")).rejects.toThrow(WhatsAppError);
  });
});

describe("messages entrants", () => {
  it("répond à un numéro inconnu sans rien créer", async () => {
    expect((await processInboundWhatsApp(msg({ from: "22399999999", text: "Mon PC ne démarre plus" }))).status).toBe("unknown_sender");
    expect(lastSent()).toMatchObject({ to: "22399999999" });
  });

  it("crée un ticket, regroupe la suite de la conversation et ignore les doublons", async () => {
    const first = msg({ text: "L'imprimante de l'accueil affiche une erreur 50.4" });
    const r1 = await processInboundWhatsApp(first);
    expect(r1.status).toBe("created");
    const number = (r1 as { ticketNumber: number }).ticketNumber;
    const t = await ticketByNumber(s.tenantId, number);
    expect(t).toMatchObject({ channel: "whatsapp", requesterId: s.requester.userId, title: "L'imprimante de l'accueil affiche une erreur 50.4" });
    expect(lastSent()).toMatchObject({ kind: "text", to: PHONE, replyTo: first.id });

    // Meta rejoue le webhook : pas de second ticket.
    expect((await processInboundWhatsApp(first)).status).toBe("duplicate");

    // Photo envoyée juste après : commentaire du même ticket, avec la pièce jointe.
    fakeMedia.set("media-1", { mimeType: "image/jpeg", content: Buffer.from("jpeg") });
    const r2 = await processInboundWhatsApp(msg({ type: "image", text: "", media: { id: "media-1", mimeType: "image/jpeg" } }));
    expect(r2).toEqual({ status: "commented", ticketNumber: number });
    const files = await withTenant(s.tenantId, (tx) => tx.select().from(ticketAttachments).where(eq(ticketAttachments.ticketId, t.id)));
    expect(files.map((f) => f.mimeType)).toEqual(["image/jpeg"]);

    // Note vocale : acceptée comme pièce jointe audio.
    fakeMedia.set("voice-1", { mimeType: "audio/ogg", content: Buffer.from("ogg") });
    const r3 = await processInboundWhatsApp(msg({ type: "audio", text: "", media: { id: "voice-1", mimeType: "audio/ogg; codecs=opus" } }));
    expect(r3.status).toBe("commented");
  });

  it("rattache une réponse citée ou « #n » au bon ticket, et une salutation donne un titre générique", async () => {
    sentWhatsApp.length = 0;
    // Plus de 10 minutes après : on simule l'ancienneté des messages précédents.
    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 3600_000) }));
    const r = await processInboundWhatsApp(msg({ text: "Bonjour" }));
    expect(r.status).toBe("created");
    const number = (r as { ticketNumber: number }).ticketNumber;
    expect((await ticketByNumber(s.tenantId, number)).title).toBe("Message WhatsApp de Demandeur Sow");
    const ack = lastSent();

    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 3600_000) }));
    const quoted = await processInboundWhatsApp(msg({ text: "C'est le PC du bureau 12", contextId: ack.id }));
    expect(quoted).toEqual({ status: "commented", ticketNumber: number });

    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 3600_000) }));
    const hash = await processInboundWhatsApp(msg({ text: `#${number} c'est réglé, merci` }));
    expect(hash).toEqual({ status: "commented", ticketNumber: number });
    const comments = await withTenant(s.tenantId, async (tx) =>
      tx.select().from(ticketComments).where(eq(ticketComments.ticketId, (await ticketByNumber(s.tenantId, number)).id)),
    );
    expect(comments.map((c) => c.body)).toContain("c'est réglé, merci");
  });

  it("ne commente jamais le ticket d'un autre demandeur", async () => {
    const theirs = await createTicket(s.otherRequester, { type: "incident", title: "Ticket de Bah" });
    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 3600_000) }));
    const r = await processInboundWhatsApp(msg({ text: `#${theirs.number} je veux voir ce ticket` }));
    expect(r.status).toBe("created");
    expect((r as { ticketNumber: number }).ticketNumber).not.toBe(theirs.number);
  });

  it("refuse les demandes WhatsApp d'une offre qui ne les inclut pas", async () => {
    await getDb().update(user).set({ phone: "22311111111" }).where(eq(user.id, other.requester.userId));
    expect((await processInboundWhatsApp(msg({ from: "22311111111", text: "Problème de messagerie" }))).status).toBe("not_included");
  });
});

describe("notifications sortantes", () => {
  it("relaie la réponse d'un agent : message libre dans les 24 h, modèle au-delà, rien si désactivé", async () => {
    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 60_000) }));
    const t = await createTicket(s.requester, { type: "incident", title: "Écran qui clignote" });
    sentWhatsApp.length = 0;
    await addComment(s.agent, t.id, { body: "Je passe dans 10 minutes." });
    expect(lastSent()).toMatchObject({ kind: "text", to: PHONE });
    expect((lastSent() as { text: string }).text).toContain("Je passe dans 10 minutes.");

    // Fenêtre de 24 h dépassée : modèle approuvé, paramètres sur une seule ligne.
    await withTenant(s.tenantId, (tx) => tx.update(whatsappMessages).set({ createdAt: new Date(Date.now() - 25 * 3600_000) }));
    await updateTicket(s.agent, t.id, { status: "resolved" });
    const tpl = lastSent();
    expect(tpl).toMatchObject({ kind: "template", template: "deme_ticket_update", language: "fr", to: PHONE });
    expect((tpl as { params: string[] }).params[0]).toBe(`#${t.number}`);
    expect((tpl as { params: string[] }).params[1]).not.toMatch(/\n/);

    await setWhatsappNotify(s.requester, false);
    sentWhatsApp.length = 0;
    await addComment(s.agent, t.id, { body: "Autre message" });
    expect(sentWhatsApp).toHaveLength(0);
    await setWhatsappNotify(s.requester, true);
  });

  it("un agent relié reçoit ses affectations ; un numéro retiré ne reçoit plus rien", async () => {
    await link(s.agent as T["requester"], AGENT_PHONE);
    sentWhatsApp.length = 0;
    const t = await createTicket(s.requester, { type: "incident", title: "Clavier cassé" });
    await updateTicket(s.admin, t.id, { assigneeId: s.agent.userId });
    expect(sentWhatsApp.some((m) => m.to === AGENT_PHONE)).toBe(true);

    await removePhone(s.agent);
    sentWhatsApp.length = 0;
    await addComment(s.requester, t.id, { body: "Toujours cassé" });
    expect(sentWhatsApp.filter((m) => m.to === AGENT_PHONE)).toHaveLength(0);
  });
});

describe("webhook Meta", () => {
  it("vérifie la signature et extrait les messages", () => {
    const raw = JSON.stringify({
      entry: [
        {
          changes: [
            {
              field: "messages",
              value: {
                metadata: { phone_number_id: "100200300" },
                contacts: [{ wa_id: PHONE, profile: { name: "Awa" } }],
                messages: [
                  { id: "wamid.A", from: PHONE, type: "text", text: { body: "Salut" }, context: { id: "wamid.Z" } },
                  { id: "wamid.B", from: PHONE, type: "document", document: { id: "m1", mime_type: "application/pdf", filename: "devis.pdf", caption: "Le devis" } },
                ],
              },
            },
            { field: "messages", value: { metadata: { phone_number_id: "autre" }, messages: [{ id: "wamid.C", from: PHONE, type: "text" }] } },
            { field: "messages", value: { statuses: [{ id: "wamid.X", status: "read" }] } },
          ],
        },
      ],
    });
    const sig = `sha256=${createHmac("sha256", "secret").update(raw).digest("hex")}`;
    expect(verifyMetaSignature(raw, sig, "secret")).toBe(true);
    expect(verifyMetaSignature(raw, sig, "autre")).toBe(false);
    expect(verifyMetaSignature(raw, null, "secret")).toBe(false);

    expect(parseWebhook(JSON.parse(raw), "100200300")).toEqual([
      { id: "wamid.A", from: PHONE, name: "Awa", type: "text", text: "Salut", media: undefined, contextId: "wamid.Z" },
      {
        id: "wamid.B",
        from: PHONE,
        name: "Awa",
        type: "document",
        text: "Le devis",
        media: { id: "m1", mimeType: "application/pdf", filename: "devis.pdf" },
        contextId: undefined,
      },
    ]);
  });
});

describe("envoi rejoué (réseau coupé)", () => {
  it("la même clé d'envoi ne crée qu'un ticket", async () => {
    const key = crypto.randomUUID();
    const a = await createTicket(s.requester, { type: "incident", title: "Wi-Fi coupé au 1er", submissionKey: key });
    const b = await createTicket(s.requester, { type: "incident", title: "Wi-Fi coupé au 1er", submissionKey: key });
    expect(b.id).toBe(a.id);
    const [c, d] = await Promise.all([
      createTicket(s.requester, { type: "incident", title: "Double clic", submissionKey: "cle-concurrente-1" }),
      createTicket(s.requester, { type: "incident", title: "Double clic", submissionKey: "cle-concurrente-1" }),
    ]);
    expect(c.id).toBe(d.id);
  });
});
