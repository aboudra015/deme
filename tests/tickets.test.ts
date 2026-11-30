import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db/client";
import { LEVELS, TICKET_STATUSES } from "@/db/schema";
import { canTransition, computePriority, TRANSITIONS } from "@/server/tickets/rules";
import {
  addComment,
  createTicket,
  getAttachment,
  getTicket,
  listTickets,
  ticketStats,
  updateTicket,
} from "@/server/tickets/service";
import { dropTenant, makeTenant, pdf } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;

beforeAll(async () => {
  s = await makeTenant("Structure");
  other = await makeTenant("Autre structure");
});

afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("règles ITIL", () => {
  it("calcule la priorité selon la matrice impact × urgence", () => {
    expect(computePriority(1, 1)).toBe(1);
    expect(computePriority(1, 2)).toBe(2);
    expect(computePriority(2, 2)).toBe(3);
    expect(computePriority(3, 3)).toBe(4);
    expect(computePriority(3, 1)).toBe(3);
    for (const i of LEVELS) for (const u of LEVELS) expect(computePriority(i, u)).toBeGreaterThanOrEqual(1);
  });

  it("définit les transitions pour chaque statut, et figent clos et annulé", () => {
    for (const st of TICKET_STATUSES) expect(TRANSITIONS[st]).toBeDefined();
    expect(canTransition("resolved", "closed")).toBe(true);
    expect(canTransition("resolved", "in_progress")).toBe(true);
    expect(canTransition("closed", "in_progress")).toBe(false);
    expect(canTransition("new", "closed")).toBe(false);
  });
});

describe("création", () => {
  it("numérote les tickets de 1 en 1 et séparément pour chaque structure", async () => {
    const a = await createTicket(s.requester, { type: "incident", title: "Imprimante en panne" });
    const b = await createTicket(s.requester, { type: "request", title: "Nouveau poste" });
    const c = await createTicket(other.requester, { type: "incident", title: "Wi-Fi coupé" });
    expect(b.number).toBe(a.number + 1);
    expect(c.number).toBe(1);
  });

  it("un demandeur crée avec un impact moyen et ne peut ni affecter ni choisir l'équipe", async () => {
    const t = await createTicket(s.requester, {
      type: "incident",
      title: "Écran noir",
      impact: 1,
      urgency: 1,
      assigneeId: s.agent.userId,
      teamId: s.teamId,
    });
    expect(t.impact).toBe(2);
    expect(t.priority).toBe(2);
    expect(t.assigneeId).toBeNull();
    expect(t.teamId).toBeNull();
    expect(t.status).toBe("new");
    expect(t.channel).toBe("portal");
  });

  it("un agent peut créer pour un demandeur, affecter et fixer l'impact", async () => {
    const t = await createTicket(s.agent, {
      type: "incident",
      title: "Serveur de fichiers inaccessible",
      impact: 1,
      urgency: 1,
      requesterId: s.requester.userId,
      assigneeId: s.agent.userId,
      teamId: s.teamId,
      categoryId: s.categoryId,
    });
    expect(t.priority).toBe(1);
    expect(t.status).toBe("assigned");
    expect(t.requesterId).toBe(s.requester.userId);
    expect(t.channel).toBe("agent");
  });

  it("refuse une équipe, une catégorie ou un agent d'une autre structure", async () => {
    await expect(createTicket(s.agent, { type: "incident", title: "Test", teamId: other.teamId })).rejects.toThrow(
      "équipe inconnue",
    );
    await expect(
      createTicket(s.agent, { type: "incident", title: "Test", categoryId: other.categoryId }),
    ).rejects.toThrow("catégorie inconnue");
    await expect(
      createTicket(s.agent, { type: "incident", title: "Test", assigneeId: other.agent.userId }),
    ).rejects.toThrow("agent inconnu");
  });

  it("refuse un demandeur comme agent affecté", async () => {
    await expect(
      createTicket(s.agent, { type: "incident", title: "Test", assigneeId: s.requester.userId }),
    ).rejects.toThrow("agent inconnu");
  });

  it("valide le titre et les pièces jointes", async () => {
    await expect(createTicket(s.requester, { type: "incident", title: "x" })).rejects.toThrow("titre invalide");
    await expect(
      createTicket(s.requester, { type: "incident", title: "Fichier lourd", attachments: [pdf("gros.pdf", 6 * 1024 * 1024)] }),
    ).rejects.toMatchObject({ code: "file_too_large" });
    await expect(
      createTicket(s.requester, {
        type: "incident",
        title: "Fichier exécutable",
        attachments: [{ filename: "x.exe", mimeType: "application/x-msdownload", content: Buffer.from("MZ") }],
      }),
    ).rejects.toMatchObject({ code: "file_type" });
  });
});

describe("visibilité", () => {
  it("un demandeur ne voit que ses tickets ; un agent voit tout", async () => {
    const mine = await createTicket(s.requester, { type: "incident", title: "Mon ticket privé" });
    await createTicket(s.otherRequester, { type: "incident", title: "Le ticket du voisin" });

    const seenByRequester = await listTickets(s.requester, { scope: "all" });
    expect(seenByRequester.every((t) => t.requesterName === "Demandeur Sow")).toBe(true);
    const seenByAgent = await listTickets(s.agent, { scope: "all" });
    expect(seenByAgent.some((t) => t.requesterName === "Demandeur Bah")).toBe(true);

    await expect(getTicket(s.otherRequester, mine.number)).rejects.toMatchObject({ code: "not_found" });
    await expect(getTicket(s.agent, mine.number)).resolves.toBeDefined();
  });

  it("une autre structure ne voit jamais le ticket, même avec son numéro", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Confidentiel" });
    const theirs = await listTickets(other.agent, { scope: "all" });
    expect(theirs.some((x) => x.title === "Confidentiel")).toBe(false);
    await expect(updateTicket(other.agent, t.id, { status: "in_progress" })).rejects.toMatchObject({
      code: "not_found",
    });
    await expect(addComment(other.agent, t.id, { body: "intrusion" })).rejects.toMatchObject({ code: "not_found" });
  });

  it("filtre par périmètre et par recherche", async () => {
    const t = await createTicket(s.agent, {
      type: "request",
      title: "Licence Office pour la comptabilité",
      assigneeId: s.agent.userId,
    });
    const mine = await listTickets(s.agent, { scope: "mine" });
    expect(mine.map((x) => x.id)).toContain(t.id);
    const unassigned = await listTickets(s.agent, { scope: "unassigned" });
    expect(unassigned.map((x) => x.id)).not.toContain(t.id);
    const byText = await listTickets(s.agent, { scope: "all", search: "licence office" });
    expect(byText.map((x) => x.id)).toEqual([t.id]);
    const byNumber = await listTickets(s.agent, { scope: "all", search: `#${t.number}` });
    expect(byNumber.map((x) => x.id)).toContain(t.id);
    const requests = await listTickets(s.agent, { scope: "all", type: "request" });
    expect(requests.every((x) => x.type === "request")).toBe(true);
  });
});

describe("cycle de vie", () => {
  it("suit le parcours complet et journalise chaque étape", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Messagerie bloquée" });

    let u = await updateTicket(s.agent, t.id, { assigneeId: s.agent.userId });
    expect(u.status).toBe("assigned");
    u = await updateTicket(s.agent, t.id, { status: "in_progress", impact: 1, urgency: 1 });
    expect(u.priority).toBe(1);
    u = await updateTicket(s.agent, t.id, { status: "resolved" });
    expect(u.resolvedAt).not.toBeNull();
    u = await updateTicket(s.agent, t.id, { status: "closed" });
    expect(u.closedAt).not.toBeNull();

    const { timeline } = await getTicket(s.agent, t.number);
    const events = timeline.filter((i) => i.kind === "event").map((i) => (i.kind === "event" ? i.type : ""));
    expect(events).toEqual([
      "created",
      "assignee_changed",
      "status_changed",
      "priority_changed",
      "status_changed",
      "status_changed",
      "status_changed",
    ]);
  });

  it("affecter depuis le formulaire (statut courant renvoyé) passe le ticket à « affecté », désaffecter le ramène à « nouveau »", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Affectation par formulaire" });
    let u = await updateTicket(s.agent, t.id, { status: "new", assigneeId: s.agent.userId });
    expect(u.status).toBe("assigned");
    u = await updateTicket(s.agent, t.id, { status: "assigned", assigneeId: null });
    expect(u.status).toBe("new");
  });

  it("refuse une transition interdite et fige un ticket clos", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Transition interdite" });
    await expect(updateTicket(s.agent, t.id, { status: "closed" })).rejects.toMatchObject({
      code: "invalid_transition",
    });
    await updateTicket(s.agent, t.id, { status: "cancelled" });
    await expect(updateTicket(s.agent, t.id, { impact: 1 })).rejects.toMatchObject({ code: "invalid_transition" });
    await expect(addComment(s.requester, t.id, { body: "encore là ?" })).rejects.toMatchObject({
      code: "invalid_transition",
    });
  });

  it("rouvrir un ticket résolu efface la date de résolution", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Réouverture" });
    await updateTicket(s.agent, t.id, { status: "resolved" });
    const u = await updateTicket(s.agent, t.id, { status: "in_progress" });
    expect(u.resolvedAt).toBeNull();
  });

  it("un demandeur ne peut pas modifier le ticket", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Pas touche" });
    await expect(updateTicket(s.requester, t.id, { status: "resolved" })).rejects.toMatchObject({
      code: "forbidden",
    });
  });
});

describe("commentaires et pièces jointes", () => {
  it("cache les notes internes et leurs pièces jointes au demandeur", async () => {
    const t = await createTicket(s.requester, {
      type: "incident",
      title: "Lenteurs réseau",
      attachments: [pdf("ping.pdf")],
    });
    await addComment(s.agent, t.id, { body: "Nous regardons.", isInternal: false });
    const note = await addComment(s.agent, t.id, {
      body: "Switch du 2e étage à remplacer.",
      isInternal: true,
      attachments: [pdf("devis.pdf")],
    });

    const forRequester = await getTicket(s.requester, t.number);
    const bodies = forRequester.timeline.flatMap((i) => (i.kind === "comment" ? [i.body] : []));
    expect(bodies).toEqual(["Nous regardons."]);
    expect(forRequester.attachments.map((a) => a.filename)).toEqual(["ping.pdf"]);

    const forAgent = await getTicket(s.agent, t.number);
    const internal = forAgent.timeline.find((i) => i.kind === "comment" && i.isInternal);
    expect(internal && internal.kind === "comment" ? internal.attachments.map((a) => a.filename) : []).toEqual([
      "devis.pdf",
    ]);

    const internalFileId = internal && internal.kind === "comment" ? internal.attachments[0].id : "";
    await expect(getAttachment(s.requester, internalFileId)).rejects.toMatchObject({ code: "not_found" });
    const file = await getAttachment(s.agent, internalFileId);
    expect(file.content.byteLength).toBe(1024);
    expect(note.isInternal).toBe(true);
  });

  it("un demandeur ne peut pas écrire de note interne", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Note interne ?" });
    const c = await addComment(s.requester, t.id, { body: "Je tente", isInternal: true });
    expect(c.isInternal).toBe(false);
  });

  it("la réponse du demandeur relance un ticket en attente", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "En attente du demandeur" });
    await updateTicket(s.agent, t.id, { status: "pending" });
    await addComment(s.requester, t.id, { body: "Voici l'information demandée." });
    const { ticket } = await getTicket(s.agent, t.number);
    expect(ticket.status).toBe("in_progress");
  });

  it("une autre structure ne peut pas télécharger la pièce jointe", async () => {
    const t = await createTicket(s.requester, {
      type: "incident",
      title: "Pièce confidentielle",
      attachments: [pdf("salaire.pdf")],
    });
    const { attachments } = await getTicket(s.agent, t.number);
    await expect(getAttachment(other.admin, attachments[0].id)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("statistiques", () => {
  it("compte les tickets ouverts, non affectés, les miens et les critiques", async () => {
    const stats = await ticketStats(s.agent);
    expect(stats.open).toBeGreaterThan(0);
    expect(stats.unassigned).toBeGreaterThanOrEqual(0);
    expect(stats.critical).toBeGreaterThanOrEqual(0);
    const forRequester = await ticketStats(s.otherRequester);
    expect(forRequester.open).toBe(1);
  });
});
