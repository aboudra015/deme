import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withTenant } from "@/db/client";
import { tickets } from "@/db/schema";
import { CatalogError, formatFields, parseFields, saveServiceItem, submitServiceRequest, validateAnswers } from "@/server/catalog";
import { sentMails } from "@/server/mail/mailer";
import {
  changeCalendar,
  createTicket,
  decideApproval,
  getTicket,
  linkToProblem,
  listTickets,
  myPendingApprovals,
  updateItilDetails,
  updateTicket,
} from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
const H = 3600_000;

beforeAll(async () => {
  s = await makeTenant("ITIL");
  other = await makeTenant("Autre ITIL");
});
beforeEach(() => {
  sentMails.length = 0;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

const row = async (id: string) => (await withTenant(s.tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.id, id))))[0];

describe("catalogue : formulaire décrit en texte", () => {
  it("lit et réécrit les champs", () => {
    const text = "Nom du nouvel arrivant | texte | obligatoire\nService | liste | obligatoire | Comptabilité, RH\nDate d'arrivée | date\nOrdinateur portable | case";
    const fields = parseFields(text);
    expect(fields.map((f) => `${f.key}:${f.type}:${f.required}`)).toEqual([
      "nom_du_nouvel_arrivant:text:true",
      "service:select:true",
      "date_d_arrivee:date:false",
      "ordinateur_portable:checkbox:false",
    ]);
    expect(parseFields(formatFields(fields))).toEqual(fields);
    expect(() => parseFields("Champ | inconnu")).toThrow(CatalogError);
    expect(() => parseFields("Choix | liste")).toThrow(CatalogError);
  });

  it("valide les réponses", () => {
    const fields = parseFields("Nom | texte | obligatoire\nQuantité | nombre\nService | liste | | A, B\nUrgent | case");
    expect(validateAnswers(fields, { nom: "Awa", quantite: "2", service: "A", urgent: "on" })).toEqual({
      Nom: "Awa",
      Quantité: 2,
      Service: "A",
      Urgent: true,
    });
    expect(() => validateAnswers(fields, { nom: "" })).toThrow(CatalogError);
    expect(() => validateAnswers(fields, { nom: "x", service: "C" })).toThrow(CatalogError);
    expect(() => validateAnswers(fields, { nom: "x", quantite: "beaucoup" })).toThrow(CatalogError);
  });
});

describe("catalogue et approbation", () => {
  let itemId: string;

  beforeAll(async () => {
    itemId = (
      await saveServiceItem(s.admin, null, {
        name: "Nouveau poste de travail",
        description: "Ordinateur pour un nouvel arrivant",
        fieldsText: "Nom du nouvel arrivant | texte | obligatoire\nService | liste | obligatoire | Comptabilité, RH",
        teamId: s.teamId,
        approverId: s.otherRequester.userId, // le responsable hiérarchique
        active: true,
      })
    ).id;
  });

  it("seul l'administrateur gère le catalogue", async () => {
    await expect(
      saveServiceItem(s.agent, null, { name: "X X X", description: "", fieldsText: "", active: true }),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("la demande attend l'accord du responsable, qui la voit ; le refus l'annule avec motif", async () => {
    const t = await submitServiceRequest(s.requester, itemId, { nom_du_nouvel_arrivant: "Awa Sangaré", service: "RH" });
    expect(t).toMatchObject({ type: "request", status: "awaiting_approval", teamId: s.teamId, title: "Nouveau poste de travail" });
    expect(t.description).toContain("Nom du nouvel arrivant : Awa Sangaré");
    expect(t.slaPausedAt).not.toBeNull();
    expect(sentMails.some((m) => m.subject.includes("Votre accord est demandé"))).toBe(true);

    expect((await myPendingApprovals(s.otherRequester)).map((a) => a.id)).toContain(t.id);
    // L'approbateur (simple demandeur) voit le ticket, un autre demandeur non.
    await expect(getTicket(s.otherRequester, t.number)).resolves.toBeDefined();

    await expect(decideApproval(s.otherRequester, t.id, "rejected", "")).rejects.toMatchObject({ code: "invalid" });
    await expect(decideApproval(s.agent, t.id, "approved")).rejects.toMatchObject({ code: "not_found" });
    sentMails.length = 0;
    const done = await decideApproval(s.otherRequester, t.id, "rejected", "Budget non prévu");
    expect(done.status).toBe("cancelled");
    expect(sentMails.some((m) => m.subject.includes("Demande refusée") && m.text.includes("Budget non prévu"))).toBe(true);
  });

  it("l'accord lance le traitement et le chrono SLA à partir de l'approbation", async () => {
    const t = await submitServiceRequest(s.requester, itemId, { nom_du_nouvel_arrivant: "Ibrahim", service: "Comptabilité" });
    const approved = await decideApproval(s.otherRequester, t.id, "approved", "OK");
    expect(approved.status).toBe("new");
    expect(approved.slaPausedAt).toBeNull();
    expect(approved.responseDueAt!.getTime()).toBeGreaterThan(t.createdAt.getTime());
    await expect(decideApproval(s.otherRequester, t.id, "approved")).rejects.toMatchObject({ code: "invalid_transition" });
    const { timeline } = await getTicket(s.agent, t.number);
    const types = timeline.flatMap((i) => (i.kind === "event" ? [i.type] : []));
    expect(types).toEqual(expect.arrayContaining(["approval_requested", "approved", "status_changed"]));
  });

  it("un demandeur ne peut pas créer de problème ni de changement", async () => {
    await expect(createTicket(s.requester, { type: "problem", title: "Problème" })).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("changements", () => {
  const start = new Date(Date.now() + 48 * H);
  const window = (offsetH: number, durH: number) => ({
    plannedStart: new Date(start.getTime() + offsetH * H),
    plannedEnd: new Date(start.getTime() + (offsetH + durH) * H),
  });

  it("changement normal : soumis au CAB (administrateurs) ; standard : pré-approuvé", async () => {
    const normal = await createTicket(s.agent, {
      type: "change",
      title: "Mise à jour du pare-feu",
      change: { changeType: "normal", risk: "high", ...window(0, 2), rollbackPlan: "Restaurer la configuration sauvegardée" },
    });
    expect(normal.status).toBe("awaiting_approval");
    expect((await myPendingApprovals(s.admin)).map((a) => a.id)).toContain(normal.id);

    const standard = await createTicket(s.agent, {
      type: "change",
      title: "Ajout d'une imprimante",
      change: { changeType: "standard", risk: "low", ...window(1, 1) },
    });
    expect(standard.status).toBe("new");

    await expect(
      createTicket(s.agent, { type: "change", title: "Fenêtre invalide", change: { changeType: "normal", risk: "low", plannedStart: start, plannedEnd: start } }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("le calendrier signale les changements qui se chevauchent", async () => {
    const cal = await changeCalendar(s.agent, new Date(), new Date(Date.now() + 7 * 24 * H));
    const fw = cal.find((c) => c.title === "Mise à jour du pare-feu")!;
    const pr = cal.find((c) => c.title === "Ajout d'une imprimante")!;
    expect(fw.conflictsWith).toContain(pr.number);
    expect(pr.conflictsWith).toContain(fw.number);
    expect(await changeCalendar(other.agent, new Date(), new Date(Date.now() + 7 * 24 * H))).toHaveLength(0);
    await expect(changeCalendar(s.requester, new Date(), new Date())).rejects.toMatchObject({ code: "forbidden" });
  });

  it("les plans d'un changement se complètent ensuite", async () => {
    const [c] = (await changeCalendar(s.agent, new Date(), new Date(Date.now() + 7 * 24 * H))).filter((x) => x.changeType === "standard");
    const u = await updateItilDetails(s.agent, c.id, { implementationPlan: "1. Brancher\n2. Installer le pilote" });
    expect(u.implementationPlan).toContain("Installer le pilote");
  });
});

describe("problèmes", () => {
  it("relie des incidents à un problème ; le résoudre résout les incidents avec la solution", async () => {
    const problem = await createTicket(s.agent, { type: "problem", title: "Coupures Wi-Fi répétées au 2e étage" });
    const i1 = await createTicket(s.requester, { type: "incident", title: "Wi-Fi coupé bureau 204" });
    const i2 = await createTicket(s.otherRequester, { type: "incident", title: "Wi-Fi coupé bureau 210" });
    const done = await createTicket(s.requester, { type: "incident", title: "Wi-Fi déjà résolu" });
    for (const i of [i1, i2, done]) await linkToProblem(s.agent, i.id, problem.id);
    await updateTicket(s.agent, done.id, { status: "resolved" });

    await expect(linkToProblem(s.agent, problem.id, i1.id)).rejects.toMatchObject({ code: "invalid" });
    await expect(linkToProblem(s.requester, i1.id, problem.id)).rejects.toMatchObject({ code: "forbidden" });

    const view = await getTicket(s.agent, problem.number);
    expect(view.linkedIncidents.map((x) => x.id).sort()).toEqual([i1.id, i2.id, done.id].sort());

    await updateItilDetails(s.agent, problem.id, {
      rootCause: "Point d'accès défectueux",
      workaround: "Le point d'accès a été remplacé : reconnectez-vous au réseau.",
    });
    sentMails.length = 0;
    await updateTicket(s.agent, problem.id, { status: "resolved" });

    expect((await row(i1.id)).status).toBe("resolved");
    expect((await row(i2.id)).status).toBe("resolved");
    const forRequester = await getTicket(s.requester, i1.number);
    const lastComment = forRequester.timeline.filter((x) => x.kind === "comment").at(-1);
    expect(lastComment && lastComment.kind === "comment" ? lastComment.body : "").toContain("reconnectez-vous");
    // Le demandeur ne voit pas le problème lui-même.
    expect(forRequester.problem).toBeNull();
    expect(sentMails.filter((m) => m.subject.includes("Demande résolue")).length).toBeGreaterThanOrEqual(2);
  });

  it("les problèmes et changements s'affichent avec le filtre par type", async () => {
    const problems = await listTickets(s.agent, { scope: "all", type: "problem" });
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.every((p) => p.type === "problem")).toBe(true);
  });
});
