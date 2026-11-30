import "dotenv/config";
import { eq } from "drizzle-orm";
import { closeDb, getDb, withTenant } from "../src/db/client";
import { categories, teams, tickets, tenants, user } from "../src/db/schema";
import { addComment, createTicket, updateTicket, type Actor } from "../src/server/tickets/service";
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

  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, tenantId));
  console.log(`Démo prête : ${tenant.name} — demo@, agent@, employe@deme.africa / ${PASSWORD}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(closeDb);
