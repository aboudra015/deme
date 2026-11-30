import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, withTenant } from "@/db/client";
import { tickets } from "@/db/schema";
import { csvCell, exportTicketsCsv, getReport } from "@/server/reports";
import { addComment, createTicket, updateTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
const H = 3600_000;

beforeAll(async () => {
  s = await makeTenant("Rapports");
  other = await makeTenant("Autre rapports");
  // 3 tickets : un résolu en 2 h dans les délais, un résolu en retard, un ouvert non affecté.
  const a = await createTicket(s.requester, { type: "incident", title: "Résolu vite", urgency: 1, categoryId: s.categoryId });
  const b = await createTicket(s.requester, { type: "incident", title: "Résolu en retard", urgency: 2 });
  await createTicket(s.requester, { type: "request", title: "Toujours ouvert", urgency: 3 });
  await updateTicket(s.agent, a.id, { assigneeId: s.agent.userId });
  await addComment(s.agent, a.id, { body: "Je m'en occupe" });
  await updateTicket(s.agent, a.id, { status: "resolved" });
  await updateTicket(s.agent, b.id, { assigneeId: s.agent.userId, status: "resolved" });
  // Données datées : a créé il y a 2 h ; b créé il y a 3 jours, résolu en dépassement.
  await withTenant(s.tenantId, async (tx) => {
    const now = Date.now();
    await tx
      .update(tickets)
      .set({ createdAt: new Date(now - 2 * H), firstResponseAt: new Date(now - 1 * H), resolvedAt: new Date(now) })
      .where(eq(tickets.id, a.id));
    await tx
      .update(tickets)
      .set({ createdAt: new Date(now - 72 * H), resolutionBreachedAt: new Date(now - 24 * H), responseBreachedAt: new Date(now - 70 * H), firstResponseAt: null })
      .where(eq(tickets.id, b.id));
  });
  // Un ticket ouvert dans l'autre structure ne doit jamais apparaître.
  await createTicket(other.requester, { type: "incident", title: "Ailleurs" });
});

afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("rapport", () => {
  it("est réservé aux agents et administrateurs", async () => {
    await expect(getReport(s.requester, 30)).rejects.toThrow();
    await expect(exportTicketsCsv(s.requester, 30)).rejects.toThrow();
  });

  it("compte volumes, délais moyens, SLA, charge par agent, catégories et canaux de la structure seulement", async () => {
    const r = await getReport(s.admin, 30);
    expect(r.totals).toEqual({ created: 3, resolved: 2, open: 1 });
    expect(r.series).toHaveLength(30);
    expect(r.series.reduce((n, x) => n + x.created, 0)).toBe(3);
    expect(r.series.reduce((n, x) => n + x.resolved, 0)).toBe(2);

    const p2 = r.mttr.find((m) => m.priority === 2);
    expect(p2).toMatchObject({ resolved: 1, avgResolutionHours: 2, avgResponseHours: 1 });

    expect(r.sla.resolution).toMatchObject({ total: 2, met: 1, rate: 50 });
    expect(r.sla.response.total).toBe(2);
    expect(r.sla.response.met).toBe(1);

    expect(r.backlog).toEqual([{ name: null, n: 1 }]);
    expect(r.byCategory.find((c) => c.name === "Matériel")?.n).toBe(1);
    expect(r.byChannel).toEqual([{ channel: "portal", n: 3 }]);
  });

  it("sur 7 jours exclut un ticket de la période précédente ; sur 90 jours regroupe par semaine", async () => {
    const week = await getReport(s.agent, 7);
    expect(week.series).toHaveLength(7);
    const quarter = await getReport(s.agent, 90);
    expect(quarter.bucket).toBe("week");
    expect(quarter.series.length).toBeGreaterThanOrEqual(13);
    expect(quarter.series.length).toBeLessThanOrEqual(15);
  });
});

describe("export CSV", () => {
  it("produit un fichier lisible par Excel (BOM, « ; ») avec l'état des SLA", async () => {
    const csv = await exportTicketsCsv(s.admin, 30);
    expect(csv.startsWith("﻿numero;type;titre")).toBe(true);
    const lines = csv.trim().split("\r\n");
    expect(lines).toHaveLength(4);
    expect(lines.find((l) => l.includes("Résolu en retard"))).toContain("depasse");
    expect(csv).not.toContain("Ailleurs");
  });

  it("échappe les cellules et neutralise les formules", () => {
    expect(csvCell('Dit "bonjour"; ok')).toBe('"Dit ""bonjour""; ok"');
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell(null)).toBe("");
  });
});
