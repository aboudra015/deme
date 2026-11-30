import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb, withTenant } from "../src/db/client";
import { categories, kbArticles, serviceItems, teams, tickets, tenants, user } from "../src/db/schema";
import { saveServiceItem } from "../src/server/catalog";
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
const PASSWORD = "demo-deme-2026";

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

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  console.log(`Démo prête : ${tenant.name} — demo@, agent@, employe@deme.africa / ${PASSWORD}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
