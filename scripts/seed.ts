import "dotenv/config";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { closeDb, getDb, withTenant } from "../src/db/client";
import { assets, automationRules, categories, kbArticles, satisfactionSurveys, serviceItems, statusServices, teams, tickets, tenants, user } from "../src/db/schema";
import { saveServiceItem } from "../src/server/catalog";
import { addRelation, linkAsset, saveAsset } from "../src/server/assets";
import { processInboundWhatsApp } from "../src/server/whatsapp/service";
import { addIncidentUpdate, createIncident, saveService } from "../src/server/status-page";
import { saveCannedResponse, saveRule } from "../src/server/automation";
import { createArticle } from "../src/server/kb";
import { addComment, createTicket, linkToProblem, updateTicket, type Actor } from "../src/server/tickets/service";
import { addMember, createTenantWithAdmin } from "../src/server/tenants";

/**
 * Données de démonstration : la structure « Démo SARL », ses utilisateurs et quelques tickets.
 * Mot de passe de tous les comptes : demo-deme-2026
 *   - demo@deme.africa     administratrice (Aminata Traoré)
 *   - agent@deme.africa    agent (Ibrahim Konaté)
 *   - employe@deme.africa  demandeuse (Mariam Cissé)
 * Relançable sans risque : chaque étape est sautée si elle a déjà été faite.
 */
// Mot de passe des comptes de démo : DEMO_PASSWORD (généré par Render pour un site accessible publiquement).
const PASSWORD = process.env.DEMO_PASSWORD || "demo-deme-2026";

async function findUser(email: string) {
  const [u] = await getDb().select().from(user).where(eq(user.email, email));
  return u;
}

async function main() {
  const db = getDb();

  let admin = await findUser("demo@deme.africa");
  if (!admin) {
    const res = await createTenantWithAdmin({
      organization: "Démo SARL",
      name: "Aminata Traoré",
      email: "demo@deme.africa",
      password: PASSWORD,
    });
    if (!res.ok) throw new Error(`Échec de la création de la démo : ${res.error}`);
    await withTenant(res.tenantId, async (tx) => {
      await tx.insert(teams).values([
        { tenantId: res.tenantId, name: "Réseau et infrastructure" },
        { tenantId: res.tenantId, name: "Applications métier" },
      ]);
      const [hardware] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.name, "Matériel"));
      await tx.insert(categories).values([
        { tenantId: res.tenantId, name: "Poste de travail", parentId: hardware.id, kind: "incident" },
        { tenantId: res.tenantId, name: "Demande de matériel", parentId: hardware.id, kind: "request" },
      ]);
    });
    admin = await findUser("demo@deme.africa");
    console.log("Structure de démo créée.");
  }
  const tenantId = admin.tenantId!;

  const agentId =
    (await findUser("agent@deme.africa"))?.id ??
    (await addMember(tenantId, { name: "Ibrahim Konaté", email: "agent@deme.africa", password: PASSWORD, role: "agent" }));
  const employeeId =
    (await findUser("employe@deme.africa"))?.id ??
    (await addMember(tenantId, { name: "Mariam Cissé", email: "employe@deme.africa", password: PASSWORD, role: "requester" }));

  const existing = await withTenant(tenantId, (tx) => tx.select({ id: tickets.id }).from(tickets).limit(1));
  if (existing.length === 0) {
    const agent: Actor = { userId: agentId, tenantId, role: "agent" };
    const employee: Actor = { userId: employeeId, tenantId, role: "requester" };
    const refs = await withTenant(tenantId, async (tx) => ({
      teams: await tx.select().from(teams),
      categories: await tx.select().from(categories),
    }));
    const team = (n: string) => refs.teams.find((x) => x.name === n)?.id ?? null;
    const cat = (n: string) => refs.categories.find((x) => x.name === n)?.id ?? null;

    const t1 = await createTicket(employee, {
      type: "incident",
      title: "L'imprimante du 2e étage ne répond plus",
      description: "Depuis ce matin, impossible d'imprimer. Le voyant orange clignote.",
      categoryId: cat("Impression"),
      urgency: 2,
    });
    await updateTicket(agent, t1.id, { assigneeId: agentId, teamId: team("Support") });
    await addComment(agent, t1.id, { body: "Je passe dans 30 minutes vérifier le bac et le toner." });

    const t2 = await createTicket(agent, {
      type: "incident",
      title: "Coupure Internet sur tout le bâtiment",
      description: "Plus aucune connexion depuis 9 h 10. Le routeur de l'opérateur est allumé.",
      categoryId: cat("Réseau et Internet"),
      impact: 1,
      urgency: 1,
      requesterId: employeeId,
      assigneeId: agentId,
      teamId: team("Réseau et infrastructure"),
    });
    await updateTicket(agent, t2.id, { status: "in_progress" });
    await addComment(agent, t2.id, { body: "Ticket ouvert chez l'opérateur, réf. 48213.", isInternal: true });

    await createTicket(employee, {
      type: "request",
      title: "Création d'un compte pour la nouvelle stagiaire",
      description: "Awa Sangaré arrive lundi au service comptable.",
      categoryId: cat("Comptes et accès"),
      urgency: 2,
    });

    const t4 = await createTicket(employee, {
      type: "incident",
      title: "Outlook demande sans cesse le mot de passe",
      categoryId: cat("Messagerie"),
      urgency: 3,
    });
    await updateTicket(agent, t4.id, { assigneeId: agentId, status: "pending" });
    await addComment(agent, t4.id, { body: "Pouvez-vous m'indiquer si cela arrive aussi sur votre téléphone ?" });

    const t5 = await createTicket(employee, {
      type: "request",
      title: "Demande d'un second écran",
      categoryId: cat("Demande de matériel"),
      urgency: 3,
    });
    await updateTicket(agent, t5.id, { assigneeId: agentId });
    await updateTicket(agent, t5.id, { status: "resolved" });
    console.log("Tickets de démo créés.");
  }

  const agentActor: Actor = { userId: agentId, tenantId, role: "agent" };
  const employeeActor: Actor = { userId: employeeId, tenantId, role: "requester" };

  // Base de connaissances
  const kb = await withTenant(tenantId, (tx) => tx.select({ id: kbArticles.id }).from(kbArticles).limit(1));
  if (kb.length === 0) {
    const cat = await withTenant(tenantId, (tx) => tx.select().from(categories));
    const c = (n: string) => cat.find((x) => x.name === n)?.id ?? null;
    const articles = [
      {
        title: "L'imprimante ne répond plus : que faire ?",
        body: "1. Vérifiez que l'imprimante est allumée et sans voyant orange.\n2. Éteignez-la 30 secondes puis rallumez-la.\n3. Vérifiez le bac papier et le toner.\n4. Sur votre poste : Paramètres > Imprimantes, supprimez la file d'attente bloquée.\n\nToujours en panne ? Ouvrez une demande en précisant le modèle et le message affiché.",
        categoryId: c("Impression"),
        audience: "public" as const,
      },
      {
        title: "Configurer sa messagerie professionnelle sur Android",
        body: "1. Ouvrez Gmail > Ajouter un compte > Exchange et Office 365.\n2. Saisissez votre adresse et votre mot de passe.\n3. Acceptez les autorisations de sécurité.\n\nSi le mot de passe est refusé plusieurs fois, ouvrez une demande « Comptes et accès ».",
        categoryId: c("Messagerie"),
        audience: "public" as const,
      },
      {
        title: "Mot de passe oublié ou compte bloqué",
        body: "Après 5 essais erronés, le compte est bloqué 15 minutes.\nPassé ce délai, réessayez. Sinon, ouvrez une demande « Comptes et accès » : un agent réinitialise votre mot de passe dans l'heure ouvrée.",
        categoryId: c("Comptes et accès"),
        audience: "public" as const,
      },
      {
        title: "Procédure : redémarrage du routeur et bascule 4G",
        body: "Réservé aux agents.\n1. Vérifier l'état du lien opérateur sur le portail.\n2. Redémarrer le routeur principal (salle serveur, baie 1).\n3. Si coupure > 15 min : activer la clé 4G de secours et prévenir la direction.",
        categoryId: c("Réseau et Internet"),
        audience: "internal" as const,
      },
    ];
    for (const a of articles) await createArticle(agentActor, { ...a, status: "published" });
    console.log("Articles de démo créés.");
  }

  // Historique sur 30 jours pour des rapports parlants
  const count = await withTenant(tenantId, (tx) => tx.select({ id: tickets.id }).from(tickets));
  if (count.length < 10) {
    const titles = [
      "Écran qui scintille",
      "Accès au dossier partagé Comptabilité",
      "Clavier défectueux",
      "Wi-Fi lent en salle de réunion",
      "Installation du logiciel de paie",
      "Mot de passe expiré",
      "Imprimante bourrage papier",
      "Nouveau badge d'accès",
      "Lenteurs sur Sage",
      "Boîte mail pleine",
    ];
    const DAY = 24 * 3600_000;
    const cats = await withTenant(tenantId, (tx) => tx.select({ id: categories.id }).from(categories));
    for (let i = 0; i < 24; i++) {
      const t = await createTicket(employeeActor, {
        type: i % 3 === 0 ? "request" : "incident",
        title: titles[i % titles.length],
        urgency: ((i % 3) + 1) as 1 | 2 | 3,
        categoryId: cats[i % cats.length]?.id ?? null,
      });
      const created = new Date(Date.now() - (29 - i) * DAY - (i % 5) * 3600_000);
      const late = i % 6 === 0;
      const resolveHours = late ? 40 : 2 + (i % 7);
      await withTenant(tenantId, (tx) =>
        tx
          .update(tickets)
          .set({
            createdAt: created,
            updatedAt: created,
            assigneeId: agentId,
            status: i > 21 ? "in_progress" : "closed",
            firstResponseAt: new Date(created.getTime() + (late ? 5 : 0.5) * 3600_000),
            responseDueAt: new Date(created.getTime() + 4 * 3600_000),
            resolutionDueAt: new Date(created.getTime() + 24 * 3600_000),
            resolvedAt: i > 21 ? null : new Date(created.getTime() + resolveHours * 3600_000),
            closedAt: i > 21 ? null : new Date(created.getTime() + (resolveHours + 24) * 3600_000),
            resolutionBreachedAt: late && i <= 21 ? new Date(created.getTime() + 24 * 3600_000) : null,
            responseBreachedAt: late ? new Date(created.getTime() + 4 * 3600_000) : null,
          })
          .where(eq(tickets.id, t.id)),
      );
    }
    console.log("Historique de démo créé.");
  }

  // Catalogue de services, problème et changement (sprint 6)
  const hasItems = await withTenant(tenantId, (tx) => tx.select({ id: serviceItems.id }).from(serviceItems).limit(1));
  if (hasItems.length === 0) {
    const adminActor: Actor = { userId: admin.id, tenantId, role: "admin" };
    const refs = await withTenant(tenantId, async (tx) => ({
      teams: await tx.select().from(teams),
      categories: await tx.select().from(categories),
    }));
    const team = (n: string) => refs.teams.find((x) => x.name === n)?.id ?? null;
    const cat = (n: string) => refs.categories.find((x) => x.name === n)?.id ?? null;
    await saveServiceItem(adminActor, null, {
      name: "Nouvel arrivant : création des accès",
      description: "Compte Windows, messagerie et accès aux applications pour un nouveau collaborateur.",
      fieldsText: "Nom complet | texte | obligatoire\nService | liste | obligatoire | Comptabilité, Commercial, Direction, Logistique\nDate d'arrivée | date | obligatoire\nBesoin d'un ordinateur | case",
      categoryId: cat("Comptes et accès"),
      teamId: team("Support"),
      approverId: admin.id,
      active: true,
    });
    await saveServiceItem(adminActor, null, {
      name: "Demande de matériel",
      description: "Écran, clavier, souris, casque… Livraison sous 5 jours ouvrés selon le stock.",
      fieldsText: "Matériel | liste | obligatoire | Écran, Clavier, Souris, Casque, Autre\nQuantité | nombre | obligatoire\nJustification | texte long",
      categoryId: cat("Demande de matériel"),
      teamId: team("Support"),
      approverId: null,
      active: true,
    });
    await saveServiceItem(adminActor, null, {
      name: "Réinitialisation de mot de passe",
      description: "Pour la messagerie ou une application métier.",
      fieldsText: "Application | liste | obligatoire | Messagerie, Logiciel comptable, Autre",
      categoryId: cat("Comptes et accès"),
      teamId: team("Support"),
      approverId: null,
      active: true,
    });

    const problem = await createTicket(agentActor, {
      type: "problem",
      title: "Coupures Internet répétées le matin",
      description: "Trois coupures en deux semaines, toujours entre 9 h et 10 h.",
      categoryId: cat("Réseau et Internet"),
      impact: 2,
      urgency: 2,
      assigneeId: agentId,
      teamId: team("Réseau et infrastructure"),
    });
    const outage = await withTenant(tenantId, (tx) =>
      tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.title, "Coupure Internet sur tout le bâtiment")),
    );
    if (outage[0]) await linkToProblem(agentActor, outage[0].id, problem.id);

    const start = new Date();
    start.setUTCDate(start.getUTCDate() + 3);
    start.setUTCHours(18, 0, 0, 0);
    await createTicket(agentActor, {
      type: "change",
      title: "Remplacement du routeur principal",
      description: "Remplacer le routeur fourni par l'opérateur par un modèle avec bascule 4G.",
      categoryId: cat("Réseau et Internet"),
      impact: 2,
      urgency: 3,
      assigneeId: agentId,
      teamId: team("Réseau et infrastructure"),
      change: {
        changeType: "normal",
        risk: "medium",
        plannedStart: start,
        plannedEnd: new Date(start.getTime() + 2 * 3600_000),
        implementationPlan: "1. Sauvegarder la configuration\n2. Installer le nouveau routeur\n3. Tester la bascule 4G",
        rollbackPlan: "Rebrancher l'ancien routeur (configuration conservée).",
      },
    });
    console.log("Catalogue, problème et changement de démo créés.");
  }

  // Parc informatique (sprint 7)
  const hasAssets = await withTenant(tenantId, (tx) =>
    tx.select({ id: assets.id }).from(assets).limit(1),
  );
  if (hasAssets.length === 0) {
    const year = new Date().getUTCFullYear();
    const soon = new Date(Date.now() + 20 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    const router = await saveAsset(agentActor, null, {
      tag: "DS-0001",
      name: "Routeur principal",
      type: "network",
      status: "in_use",
      manufacturer: "Huawei",
      model: "AR651",
      location: "Siège > Local technique",
    });
    const sw = await saveAsset(agentActor, null, {
      tag: "DS-0002",
      name: "Switch 2e étage",
      type: "network",
      status: "in_use",
      manufacturer: "TP-Link",
      model: "TL-SG1024",
      location: "Siège > 2e étage",
    });
    const printer = await saveAsset(agentActor, null, {
      tag: "DS-0003",
      name: "Imprimante 2e étage",
      type: "printer",
      status: "in_use",
      manufacturer: "HP",
      model: "LaserJet Pro M404",
      serialNumber: "PHB8K21234",
      location: "Siège > 2e étage",
      purchaseDate: `${year - 3}-02-10`,
      warrantyEnd: soon,
    });
    const server = await saveAsset(agentActor, null, {
      tag: "DS-0004",
      name: "Serveur de fichiers",
      type: "server",
      status: "in_use",
      manufacturer: "Dell",
      model: "PowerEdge T150",
      location: "Siège > Local technique",
      purchaseDate: `${year - 2}-09-01`,
      warrantyEnd: `${year + 1}-09-01`,
    });
    const laptop = await saveAsset(agentActor, null, {
      tag: "DS-0010",
      name: "Portable Mariam Cissé",
      type: "laptop",
      status: "in_use",
      manufacturer: "Lenovo",
      model: "ThinkPad E14",
      serialNumber: "PF4XYZ12",
      assignedToId: employeeId,
      location: "Siège > Comptabilité",
      purchaseDate: `${year - 1}-01-15`,
      warrantyEnd: `${year + 2}-01-15`,
    });
    await saveAsset(agentActor, null, {
      tag: "DS-0011",
      name: "Portable de remplacement",
      type: "laptop",
      status: "in_stock",
      manufacturer: "HP",
      model: "ProBook 440",
      location: "Magasin",
    });
    await saveAsset(agentActor, null, {
      tag: "DS-0012",
      name: "Écran 24 pouces",
      type: "monitor",
      status: "maintenance",
      manufacturer: "Samsung",
      model: "S24R350",
      location: "Atelier",
    });
    await addRelation(agentActor, sw.id, router.id, "connected_to");
    await addRelation(agentActor, printer.id, sw.id, "connected_to");
    await addRelation(agentActor, server.id, router.id, "depends_on");
    await addRelation(agentActor, laptop.id, server.id, "depends_on");

    const byTitle = async (title: string) =>
      (
        await withTenant(tenantId, (tx) =>
          tx
            .select({ id: tickets.id })
            .from(tickets)
            .where(eq(tickets.title, title)),
        )
      )[0];
    const outage = await byTitle("Coupure Internet sur tout le bâtiment");
    if (outage) await linkAsset(agentActor, outage.id, router.id);
    const print = await byTitle("L'imprimante du 2e étage ne répond plus");
    if (print) await linkAsset(agentActor, print.id, printer.id);
    const outlook = await byTitle("Outlook demande sans cesse le mot de passe");
    if (outlook) await linkAsset(agentActor, outlook.id, laptop.id);
    console.log("Parc de démo créé.");
  }

  // Canal WhatsApp (sprint 8) : numéro de la demandeuse relié, et un premier message reçu.
  const waTicket = await withTenant(tenantId, (tx) =>
    tx.select({ id: tickets.id }).from(tickets).where(eq(tickets.channel, "whatsapp")).limit(1),
  );
  if (waTicket.length === 0) {
    await db.update(user).set({ phone: "22370000003", whatsappNotify: true }).where(eq(user.id, employeeId));
    await processInboundWhatsApp({
      id: `wamid.demo-${crypto.randomUUID()}`,
      from: "22370000003",
      name: "Mariam Cissé",
      type: "text",
      text: "Bonjour, le scanner de la comptabilité ne s'allume plus depuis ce matin.",
    });
    console.log("Ticket WhatsApp de démo créé (demandeuse : +223 70 00 00 03).");
  }

  // Page d'état des services et satisfaction (sprint 9)
  const hasServices = await withTenant(tenantId, (tx) => tx.select({ id: statusServices.id }).from(statusServices).limit(1));
  if (hasServices.length === 0) {
    const mail = await saveService(agentActor, null, { name: "Messagerie", description: "Emails et calendriers", position: 1 });
    const net = await saveService(agentActor, null, { name: "Internet", description: "Accès Internet du siège", position: 2 });
    await saveService(agentActor, null, { name: "Logiciel comptable", position: 3 });
    await saveService(agentActor, null, { name: "Impression", position: 4 });
    const old = await createIncident(agentActor, {
      title: "Coupure de la fibre",
      effect: "major_outage",
      serviceIds: [net.id, mail.id],
      message: "La fibre de l'opérateur est coupée depuis 9 h 10. Nous l'avons contacté.",
    });
    await addIncidentUpdate(agentActor, old.id, { state: "identified", message: "Travaux de voirie : câble sectionné. Réparation en cours." });
    await addIncidentUpdate(agentActor, old.id, { state: "resolved", message: "Connexion rétablie à 13 h 40." });
    await createIncident(agentActor, {
      title: "Lenteurs à l'envoi des emails",
      effect: "degraded",
      serviceIds: [mail.id],
      message: "Les emails partent avec quelques minutes de retard. Les messages ne sont pas perdus.",
    });
    await db.update(tenants).set({ statusPagePublic: true }).where(eq(tenants.id, tenantId));

    // Enquêtes de satisfaction sur l'historique (notes plutôt bonnes, quelques déceptions).
    const done = await withTenant(tenantId, (tx) =>
      tx
        .select({ id: tickets.id, assigneeId: tickets.assigneeId, resolvedAt: tickets.resolvedAt })
        .from(tickets)
        .where(and(isNotNull(tickets.resolvedAt), isNull(tickets.problemId))),
    );
    const ratings = [5, 4, 5, 3, 5, 4, 2, 5, 4, 5, 5, 4, 1, 5, 4];
    const comments: Record<number, string> = {
      0: "Très rapide, merci Ibrahim !",
      3: "Résolu, mais il a fallu relancer deux fois.",
      6: "Le problème est revenu le lendemain.",
      12: "Trois jours sans imprimante, c'est trop long.",
    };
    await withTenant(tenantId, async (tx) => {
      for (const [i, t] of done.entries()) {
        const answered = i % 5 !== 4; // environ 80 % de réponses
        const rating = ratings[i % ratings.length];
        await tx.insert(satisfactionSurveys).values({
          tenantId,
          ticketId: t.id,
          requesterId: employeeId,
          assigneeId: t.assigneeId,
          tokenHash: `seed-${t.id}`,
          sentAt: t.resolvedAt!,
          rating: answered ? rating : null,
          comment: answered ? (comments[i % ratings.length] ?? null) : null,
          answeredVia: answered ? (i % 3 === 0 ? "whatsapp" : "web") : null,
          answeredAt: answered ? new Date(t.resolvedAt!.getTime() + 2 * 3600_000) : null,
        }).onConflictDoNothing();
      }
    });
    console.log("Page d'état et enquêtes de satisfaction de démo créées (page publique : /status/<slug>).");
  }

  // Automatisations (sprint 10) : règles de routage et réponses types.
  const hasRules = await withTenant(tenantId, (tx) => tx.select({ id: automationRules.id }).from(automationRules).limit(1));
  if (hasRules.length === 0) {
    const adminActor: Actor = { userId: admin.id, tenantId, role: "admin" };
    const refs = await withTenant(tenantId, async (tx) => ({ teams: await tx.select().from(teams), categories: await tx.select().from(categories) }));
    const team = (n: string) => refs.teams.find((x) => x.name === n)?.id ?? null;
    const none = { types: [], categoryIds: [], channels: [] };
    await saveRule(adminActor, null, {
      name: "Coupures réseau → équipe Réseau, priorité haute",
      position: 1,
      active: true,
      conditions: { ...none, keywords: ["internet", "wifi", "wi-fi", "réseau", "connexion", "vpn", "fibre"] },
      setTeamId: team("Réseau et infrastructure"),
      assignMode: "least_loaded",
      setImpact: 1,
      setUrgency: 2,
    });
    await saveRule(adminActor, null, {
      name: "Imprimantes → Support",
      position: 2,
      active: true,
      conditions: { ...none, keywords: ["imprimante", "impression", "toner", "scanner"] },
      setTeamId: team("Support"),
      assignMode: "least_loaded",
    });
    await saveRule(adminActor, null, {
      name: "Messages WhatsApp → Support",
      position: 3,
      active: true,
      conditions: { ...none, keywords: [], channels: ["whatsapp"] },
      setTeamId: team("Support"),
      assignMode: "none",
    });
    await saveCannedResponse(agentActor, null, {
      title: "Demande de précision",
      body: "Bonjour {demandeur},\n\nPour avancer sur votre demande {numero}, pouvez-vous nous envoyer une capture d'écran du message d'erreur ?\n\nMerci,\n{agent}",
      setStatus: "pending",
    });
    await saveCannedResponse(agentActor, null, {
      title: "Redémarrage du poste",
      body: "Bonjour {demandeur},\n\nPouvez-vous redémarrer complètement votre ordinateur (Démarrer > Arrêter, puis rallumer) et nous dire si le problème persiste ?\n\n{agent}",
    });
    await saveCannedResponse(agentActor, null, {
      title: "Résolu — à confirmer",
      body: "Bonjour {demandeur},\n\nLe problème « {titre} » est corrigé de notre côté. N'hésitez pas à répondre si ce n'est pas le cas.\n\nBonne journée,\n{agent}",
      setStatus: "resolved",
    });
    console.log("Règles de routage et réponses types de démo créées.");
  }

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  // Mot de passe affiché seulement s'il s'agit de celui, connu, du développement local.
  const shown = process.env.DEMO_PASSWORD ? "mot de passe DEMO_PASSWORD" : PASSWORD;
  console.log(`Démo prête : ${tenant.name} — demo@, agent@, employe@deme.africa / ${shown}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
