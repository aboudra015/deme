import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { automationRules, teamMembers, teams, tenants, ticketEvents } from "@/db/schema";
import {
  AutomationError,
  deleteCannedResponse,
  fillTemplate,
  listCannedResponses,
  listRules,
  matchRule,
  parseKeywords,
  saveCannedResponse,
  saveRule,
} from "@/server/automation";
import { createTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let networkTeam: string;
const none = { types: [], categoryIds: [], channels: [], keywords: [] };

beforeAll(async () => {
  s = await makeTenant("Automatisation");
  other = await makeTenant("Autre automatisation");
  networkTeam = await withTenant(s.tenantId, async (tx) => {
    const [t] = await tx.insert(teams).values({ tenantId: s.tenantId, name: "Réseau" }).returning();
    await tx.insert(teamMembers).values([
      { tenantId: s.tenantId, teamId: t.id, userId: s.agent.userId },
      { tenantId: s.tenantId, teamId: t.id, userId: s.admin.userId },
    ]);
    return t.id;
  });
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("conditions des règles", () => {
  it("mots-clés sans accents ni casse, mots entiers, toutes les conditions requises", () => {
    const d = { type: "incident", categoryId: null, channel: "portal", title: "Le VPN ne se connecte plus", description: "Réseau très lent" };
    expect(matchRule({ ...none, keywords: ["vpn"] }, d)).toBe(true);
    expect(matchRule({ ...none, keywords: ["reseau"] }, d)).toBe(true);
    expect(matchRule({ ...none, keywords: ["vp"] }, d)).toBe(false);
    expect(matchRule({ ...none, keywords: ["imprimante", "ne se connecte"] }, d)).toBe(true);
    expect(matchRule({ ...none, keywords: ["vpn"], channels: ["whatsapp"] }, d)).toBe(false);
    expect(matchRule({ ...none, types: ["request"] }, d)).toBe(false);
    expect(parseKeywords("vpn, Wi-Fi\n  réseau ,vpn,a")).toEqual(["vpn", "Wi-Fi", "réseau"]);
  });
});

describe("routage à la création", () => {
  it("applique la première règle active : équipe, agent le moins chargé, priorité ; le journal le note", async () => {
    await saveRule(s.admin, null, {
      name: "Coupures réseau",
      position: 1,
      active: true,
      conditions: { ...none, keywords: ["internet", "wifi", "réseau"] },
      setTeamId: networkTeam,
      assignMode: "least_loaded",
      setImpact: 1,
      setUrgency: 1,
    });
    await saveRule(s.admin, null, {
      name: "Règle trop large en second",
      position: 2,
      active: true,
      conditions: { ...none, types: ["incident"] },
      assignMode: "user",
      setAssigneeId: s.admin.userId,
    });
    // L'agent a déjà deux tickets ouverts : l'admin (membre de l'équipe) est moins chargé.
    await createTicket(s.agent, { type: "incident", title: "Charge 1", assigneeId: s.agent.userId });
    await createTicket(s.agent, { type: "incident", title: "Charge 2", assigneeId: s.agent.userId });

    const t = await createTicket(s.requester, { type: "incident", title: "Plus d'Internet au 2e étage", urgency: 3 });
    expect(t).toMatchObject({ teamId: networkTeam, assigneeId: s.admin.userId, impact: 1, urgency: 1, priority: 1, status: "assigned" });
    const events = await withTenant(s.tenantId, (tx) => tx.select().from(ticketEvents).where(eq(ticketEvents.ticketId, t.id)));
    expect(events.find((e) => e.type === "rule_applied")?.toValue).toBe("Coupures réseau");
    const [rule] = (await listRules(s.admin)).filter((r) => r.name === "Coupures réseau");
    expect(rule.hits).toBe(1);
  });

  it("équipe sans agent : le moins chargé est choisi parmi tous les agents", async () => {
    const emptyTeam = await withTenant(s.tenantId, async (tx) => (await tx.insert(teams).values({ tenantId: s.tenantId, name: "Vide" }).returning())[0].id);
    await saveRule(s.admin, null, {
      name: "Équipe vide",
      position: 0,
      active: true,
      conditions: { ...none, keywords: ["scanner"] },
      setTeamId: emptyTeam,
      assignMode: "least_loaded",
    });
    const t = await createTicket(s.requester, { type: "incident", title: "Le scanner est bloqué" });
    expect(t.teamId).toBe(emptyTeam);
    expect([s.admin.userId, s.agent.userId]).toContain(t.assigneeId);
  });

  it("un choix explicite de l'agent l'emporte sur la règle", async () => {
    const t = await createTicket(s.agent, {
      type: "incident",
      title: "Wifi coupé en salle de réunion",
      assigneeId: s.agent.userId,
      impact: 3,
      urgency: 3,
    });
    expect(t).toMatchObject({ assigneeId: s.agent.userId, impact: 3, urgency: 3, teamId: networkTeam });
  });

  it("une règle inactive, d'une autre structure ou d'une offre sans automatisation ne s'applique pas", async () => {
    await withTenant(s.tenantId, (tx) => tx.update(automationRules).set({ active: false }));
    const t1 = await createTicket(s.requester, { type: "incident", title: "Réseau en panne encore" });
    expect(t1.teamId).toBeNull();
    await withTenant(s.tenantId, (tx) => tx.update(automationRules).set({ active: true }));

    const t2 = await createTicket(other.requester, { type: "incident", title: "Internet coupé chez l'autre" });
    expect(t2).toMatchObject({ teamId: null, assigneeId: null });

    await getDb().update(tenants).set({ plan: "free" }).where(eq(tenants.id, s.tenantId));
    const t3 = await createTicket(s.requester, { type: "incident", title: "Internet coupé, offre gratuite" });
    expect(t3.teamId).toBeNull();
    await getDb().update(tenants).set({ plan: "trial" }).where(eq(tenants.id, s.tenantId));
  });

  it("refuse une règle sans condition, sans effet, ou désignant quelqu'un d'une autre structure", async () => {
    const base = { name: "Test", active: true, assignMode: "none" as const };
    await expect(saveRule(s.admin, null, { ...base, conditions: none, setTeamId: networkTeam })).rejects.toThrow(AutomationError);
    await expect(saveRule(s.admin, null, { ...base, conditions: { ...none, keywords: ["x1"] } })).rejects.toThrow(AutomationError);
    await expect(
      saveRule(s.admin, null, { ...base, assignMode: "user", setAssigneeId: other.agent.userId, conditions: { ...none, keywords: ["x1"] } }),
    ).rejects.toThrow(AutomationError);
    await expect(saveRule(s.agent, null, { ...base, conditions: { ...none, keywords: ["x1"] }, setTeamId: networkTeam })).rejects.toThrow(AutomationError);
  });
});

describe("réponses types", () => {
  it("remplit les variables et reste propre à la structure", async () => {
    expect(fillTemplate("Bonjour {demandeur}, le ticket {numero} ({titre}) est suivi par {agent}. {inconnu}", {
      requester: "Awa",
      number: 42,
      title: "VPN",
      agent: "Ibrahim",
    })).toBe("Bonjour Awa, le ticket #42 (VPN) est suivi par Ibrahim. {inconnu}");
    const { id } = await saveCannedResponse(s.agent, null, { title: "Demande de précision", body: "Pouvez-vous envoyer une capture, {demandeur} ?", setStatus: "pending" });
    expect((await listCannedResponses(s.agent)).map((c) => c.title)).toEqual(["Demande de précision"]);
    expect(await listCannedResponses(other.agent)).toEqual([]);
    await expect(saveCannedResponse(s.requester, null, { title: "Non", body: "Non" })).rejects.toThrow(AutomationError);
    await expect(saveCannedResponse(s.agent, null, { title: "Statut faux", body: "abc", setStatus: "n_importe" })).rejects.toThrow(AutomationError);
    await deleteCannedResponse(s.agent, id);
    expect(await listCannedResponses(s.agent)).toEqual([]);
  });
});
