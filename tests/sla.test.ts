import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, withTenant } from "@/db/client";
import { slaPolicies, ticketEvents, tickets } from "@/db/schema";
import { sentMails } from "@/server/mail/mailer";
import { DEFAULT_CALENDAR } from "@/server/sla/calendar";
import { checkTenantSla, DEFAULT_POLICIES, dueDates, slaChanges, type SlaConfig } from "@/server/sla/service";
import { addComment, createTicket, listTickets, ticketStats, updateTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
const MIN = 60_000;
const plus = (d: Date, minutes: number) => new Date(d.getTime() + minutes * MIN);

beforeAll(async () => {
  s = await makeTenant("SLA");
  // Politiques 24 h/24 pour des tests indépendants du jour et de l'heure d'exécution.
  await withTenant(s.tenantId, (tx) =>
    tx.insert(slaPolicies).values(
      ([1, 2, 3, 4] as const).map((priority) => ({
        tenantId: s.tenantId,
        priority,
        responseMinutes: 60 * priority,
        resolutionMinutes: 240 * priority,
        businessHours: false,
      })),
    ),
  );
});
beforeEach(() => {
  sentMails.length = 0;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await closeDb();
});

const events = (ticketId: string) =>
  // Ordre explicite : sans ORDER BY, PostgreSQL peut renvoyer les lignes dans n'importe quel ordre.
  withTenant(s.tenantId, (tx) => tx.select().from(ticketEvents).where(eq(ticketEvents.ticketId, ticketId)).orderBy(asc(ticketEvents.createdAt)));

describe("échéances", () => {
  it("sont fixées à la création selon la priorité", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Échéances P3", urgency: 2 });
    expect(t.priority).toBe(3);
    expect(t.responseDueAt).toEqual(plus(t.createdAt, 180));
    expect(t.resolutionDueAt).toEqual(plus(t.createdAt, 720));
  });

  it("sont recalculées quand la priorité change", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Escalade de priorité", urgency: 2 });
    const u = await updateTicket(s.agent, t.id, { impact: 1, urgency: 1 });
    expect(u.priority).toBe(1);
    expect(u.responseDueAt).toEqual(plus(t.createdAt, 60));
    expect(u.resolutionDueAt).toEqual(plus(t.createdAt, 240));
  });

  it("par défaut : heures ouvrées de Bamako et objectifs standard", () => {
    const config: SlaConfig = { calendar: DEFAULT_CALENDAR, policies: DEFAULT_POLICIES };
    // Vendredi 4 déc. 2026, 16 h ; P1 : réponse 30 min, résolution 4 h ouvrées → lundi 7 déc., 11 h
    const d = dueDates(new Date("2026-12-04T16:00:00Z"), 1, 0, config);
    expect(d.responseDueAt).toEqual(new Date("2026-12-04T16:30:00Z"));
    expect(d.resolutionDueAt).toEqual(new Date("2026-12-07T11:00:00Z"));
  });
});

describe("pause du chrono", () => {
  it("s'arrête en attente / résolu et repousse l'échéance du temps passé en pause", () => {
    const config: SlaConfig = { calendar: DEFAULT_CALENDAR, policies: { ...DEFAULT_POLICIES } };
    for (const p of [1, 2, 3, 4] as const) config.policies[p] = { ...config.policies[p], businessHours: false };
    const created = new Date("2026-12-01T09:00:00Z");
    const base = {
      createdAt: created,
      status: "in_progress",
      priority: 3,
      slaPausedAt: null,
      slaPausedMinutes: 0,
      firstResponseAt: created,
    } as unknown as typeof tickets.$inferSelect;

    const pause = slaChanges(base, { status: "pending", priority: 3 }, config, { now: plus(created, 60) });
    expect(pause.slaPausedAt).toEqual(plus(created, 60));

    const paused = { ...base, status: "pending", slaPausedAt: plus(created, 60) } as typeof base;
    const resume = slaChanges(paused, { status: "in_progress", priority: 3 }, config, { now: plus(created, 150) });
    expect(resume.slaPausedMinutes).toBe(90);
    expect(resume.slaPausedAt).toBeNull();
    expect(resume.resolutionDueAt).toEqual(plus(created, 24 * 60 + 90));
  });

  it("un ticket en attente n'est jamais signalé en dépassement", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "En attente longtemps", urgency: 2 });
    await updateTicket(s.agent, t.id, { status: "pending" });
    const alerts = await checkTenantSla(s.tenantId, plus(t.createdAt, 100_000));
    expect(alerts.filter((a) => a.ticket.id === t.id)).toHaveLength(0);
  });
});

describe("surveillance", () => {
  it("alerte à 75 %, signale le dépassement une seule fois, et journalise", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Surveillance P3", urgency: 2 });
    await updateTicket(s.admin, t.id, { assigneeId: s.agent.userId });
    // L'affectation n'est pas une réponse : le chrono de prise en charge court toujours.
    const mine = (a: { ticket: { id: string } }) => a.ticket.id === t.id;

    expect((await checkTenantSla(s.tenantId, plus(t.createdAt, 100))).filter(mine)).toHaveLength(0);
    const warn = (await checkTenantSla(s.tenantId, plus(t.createdAt, 136))).filter(mine); // 75 % de 180
    expect(warn.map((a) => `${a.kind}:${a.level}`)).toEqual(["response:warning"]);
    expect((await checkTenantSla(s.tenantId, plus(t.createdAt, 140))).filter(mine)).toHaveLength(0);

    const breach = (await checkTenantSla(s.tenantId, plus(t.createdAt, 181))).filter(mine);
    expect(breach.map((a) => `${a.kind}:${a.level}`)).toEqual(["response:breached"]);

    const late = (await checkTenantSla(s.tenantId, plus(t.createdAt, 721))).filter(mine);
    expect(late.map((a) => `${a.kind}:${a.level}`)).toEqual(["resolution:breached"]);

    const types = (await events(t.id)).filter((e) => e.type.startsWith("sla_")).map((e) => `${e.type}:${e.toValue}`);
    expect(types).toEqual(["sla_warning:response", "sla_breached:response", "sla_breached:resolution"]);
    expect((await events(t.id)).filter((e) => e.type.startsWith("sla_")).every((e) => e.isInternal)).toBe(true);

    const stats = await ticketStats(s.agent);
    expect(stats.breached).toBeGreaterThanOrEqual(1);
    const breached = await listTickets(s.agent, { scope: "breached" });
    expect(breached.map((x) => x.id)).toContain(t.id);
  });

  it("une réponse publique de l'agent arrête le chrono de prise en charge", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Répondu à temps", urgency: 2 });
    await addComment(s.agent, t.id, { body: "Bien reçu, je regarde." });
    const [row] = await withTenant(s.tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.id, t.id)));
    expect(row.firstResponseAt).not.toBeNull();
    const alerts = (await checkTenantSla(s.tenantId, plus(t.createdAt, 200))).filter((a) => a.ticket.id === t.id);
    expect(alerts).toHaveLength(0);
  });

  it("une note interne ne compte pas comme réponse", async () => {
    const t = await createTicket(s.requester, { type: "incident", title: "Note interne seulement", urgency: 2 });
    await addComment(s.agent, t.id, { body: "À voir demain", isInternal: true });
    const [row] = await withTenant(s.tenantId, (tx) => tx.select().from(tickets).where(eq(tickets.id, t.id)));
    expect(row.firstResponseAt).toBeNull();
  });
});

describe("notifications SLA", () => {
  it("alerte → agent affecté ; dépassement → agent et administrateurs (escalade)", async () => {
    const { notifySla } = await import("@/server/notifications");
    const t = await createTicket(s.requester, { type: "incident", title: "Escalade email", urgency: 2 });
    const assigned = await updateTicket(s.admin, t.id, { assigneeId: s.agent.userId });
    sentMails.length = 0;

    await notifySla({ tenantId: s.tenantId, ticket: assigned, kind: "response", level: "warning" });
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0].subject).toContain("Échéance proche (prise en charge)");

    sentMails.length = 0;
    await notifySla({ tenantId: s.tenantId, ticket: assigned, kind: "resolution", level: "breached" });
    expect(sentMails).toHaveLength(2);
    expect(sentMails.every((m) => m.subject.includes("Délai dépassé (résolution)"))).toBe(true);
  });
});

describe("réglages SLA", () => {
  it("l'administrateur enregistre calendrier, fériés et objectifs ; les autres sont refusés", async () => {
    const { getSlaSettings, saveSlaSettings } = await import("@/server/sla/settings");
    const input = {
      workdays: [1, 2, 3, 4, 5, 6],
      startMinute: 450,
      endMinute: 960,
      maliHolidays: true,
      extraHolidays: ["2027-03-10", "2027-05-17"],
      policies: ([1, 2, 3, 4] as const).map((priority) => ({
        priority,
        responseMinutes: 60 * priority,
        resolutionMinutes: 240 * priority,
        businessHours: false,
      })),
    };
    await expect(saveSlaSettings(s.agent, input)).rejects.toMatchObject({ code: "forbidden" });
    await expect(saveSlaSettings(s.admin, { ...input, endMinute: 300 })).rejects.toMatchObject({ code: "invalid" });
    await saveSlaSettings(s.admin, input);
    const cfg = await getSlaSettings(s.admin);
    expect(cfg.calendar).toMatchObject({ workdays: [1, 2, 3, 4, 5, 6], startMinute: 450, extraHolidays: ["2027-03-10", "2027-05-17"] });
    expect(cfg.policies[2].resolutionMinutes).toBe(480);
  });
});
