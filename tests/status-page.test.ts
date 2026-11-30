import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { tenants } from "@/db/schema";
import { addIncidentUpdate, createIncident, publicStatus, saveService, saveVisibilitySettings, statusForMembers, StatusError, worst } from "@/server/status-page";
import { createTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let slug: string;

beforeAll(async () => {
  s = await makeTenant("Statut");
  other = await makeTenant("Autre statut");
  slug = (await getDb().select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, s.tenantId)))[0].slug;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("page d'état des services", () => {
  it("l'état d'un service découle du plus grave de ses incidents en cours", async () => {
    expect(worst([])).toBe("operational");
    expect(worst(["maintenance", "major_outage", "degraded"])).toBe("major_outage");

    const mail = await saveService(s.agent, null, { name: "Messagerie", position: 1 });
    const net = await saveService(s.agent, null, { name: "Internet", position: 2 });
    await saveService(s.agent, null, { name: "Logiciel de paie", position: 3 });
    await expect(saveService(s.requester, null, { name: "Interdit" })).rejects.toThrow(StatusError);

    const ticket = await createTicket(s.agent, { type: "incident", title: "Panne fibre opérateur" });
    const inc = await createIncident(s.agent, {
      title: "Coupure Internet",
      effect: "major_outage",
      serviceIds: [net.id, mail.id],
      message: "La fibre de l'opérateur est coupée, nous l'avons contacté.",
      ticketNumber: ticket.number,
    });
    await createIncident(s.agent, { title: "Lenteurs messagerie", effect: "degraded", serviceIds: [mail.id], message: "Envois lents." });

    const view = await statusForMembers(s.requester);
    expect(view.overall).toBe("major_outage");
    expect(Object.fromEntries(view.services.map((x) => [x.name, x.status]))).toEqual({
      Messagerie: "major_outage",
      Internet: "major_outage",
      "Logiciel de paie": "operational",
    });
    // Le lien vers le ticket interne n'est donné qu'aux agents.
    expect(view.active.find((i) => i.title === "Coupure Internet")).not.toHaveProperty("ticketNumber");
    expect((await statusForMembers(s.agent)).active.find((i) => i.title === "Coupure Internet")?.ticketNumber).toBe(ticket.number);

    await addIncidentUpdate(s.agent, inc.id, { state: "resolved", message: "La fibre est rétablie." });
    await expect(addIncidentUpdate(s.agent, inc.id, { state: "monitoring", message: "Trop tard" })).rejects.toThrow(StatusError);
    const after = await statusForMembers(s.agent);
    expect(after.overall).toBe("degraded");
    expect(after.recent.map((i) => i.title)).toEqual(["Coupure Internet"]);
    expect(after.recent[0].updates.map((u) => u.state)).toEqual(["resolved", "investigating"]);
  });

  it("refuse un incident sans service ou avec le service d'une autre structure", async () => {
    const foreign = await saveService(other.agent, null, { name: "Service étranger" });
    await expect(createIncident(s.agent, { title: "Test", effect: "degraded", serviceIds: [], message: "abc" })).rejects.toThrow(StatusError);
    await expect(createIncident(s.agent, { title: "Test", effect: "degraded", serviceIds: [foreign.id], message: "abc" })).rejects.toThrow(StatusError);
  });

  it("la page publique n'existe que si l'administrateur l'a ouverte, sans donnée interne", async () => {
    expect(await publicStatus(slug)).toBeNull();
    await expect(saveVisibilitySettings(s.agent, { csatEnabled: true, statusPagePublic: true })).rejects.toThrow(StatusError);
    await saveVisibilitySettings(s.admin, { csatEnabled: true, statusPagePublic: true });
    const page = await publicStatus(slug);
    expect(page?.tenant.name).toBe("Statut");
    expect(page?.services).toHaveLength(3);
    expect(JSON.stringify(page)).not.toContain("ticketNumber");
    expect(await publicStatus("pas-de-slug-pareil")).toBeNull();
    expect(await publicStatus("../etc")).toBeNull();

    // Offre sans page d'état : fermée même si l'option est cochée.
    await getDb().update(tenants).set({ plan: "free" }).where(eq(tenants.id, s.tenantId));
    expect(await publicStatus(slug)).toBeNull();
    await getDb().update(tenants).set({ plan: "trial" }).where(eq(tenants.id, s.tenantId));
  });
});
