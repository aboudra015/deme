import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb, withTenant } from "@/db/client";
import { tenants, webhookDeliveries, webhookEndpoints } from "@/db/schema";
import { answerSurveyForTicket } from "@/server/satisfaction";
import { addComment, createTicket, updateTicket } from "@/server/tickets/service";
import {
  createEndpoint,
  deleteEndpoint,
  deliverDue,
  DISABLE_AFTER_FAILURES,
  isPrivateAddress,
  listEndpoints,
  MAX_ATTEMPTS,
  sign,
  testEndpoint,
  updateEndpoint,
  validateWebhookUrl,
  WebhookError,
} from "@/server/webhooks";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let server: Server;
let base: string;
let mode: "ok" | "fail" = "ok";
const received: { headers: IncomingMessage["headers"]; body: string }[] = [];

beforeAll(async () => {
  s = await makeTenant("Webhooks");
  other = await makeTenant("Autre webhooks");
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      received.push({ headers: req.headers, body });
      res.statusCode = mode === "ok" ? 200 : 500;
      res.end("ok");
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
beforeEach(() => {
  received.length = 0;
  mode = "ok";
});
afterAll(async () => {
  server.close();
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

const deliveries = async (tenantId: string) => withTenant(tenantId, (tx) => tx.select().from(webhookDeliveries));

describe("adresses de réception", () => {
  it("refuse le réseau interne en production (SSRF)", () => {
    const saved = process.env.WEBHOOKS_ALLOW_PRIVATE;
    delete process.env.WEBHOOKS_ALLOW_PRIVATE;
    try {
      for (const ip of ["10.1.2.3", "127.0.0.1", "169.254.169.254", "172.20.0.1", "192.168.1.10", "100.64.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) {
        expect(isPrivateAddress(ip)).toBe(true);
      }
      expect(isPrivateAddress("41.73.110.10")).toBe(false);
      expect(isPrivateAddress("2c0f:f5c0::1")).toBe(false);
      expect(() => validateWebhookUrl("http://exemple.ml/hook")).toThrow(WebhookError); // HTTPS obligatoire
      expect(() => validateWebhookUrl("https://127.0.0.1/hook")).toThrow(WebhookError);
      expect(() => validateWebhookUrl("https://localhost/hook")).toThrow(WebhookError);
      expect(() => validateWebhookUrl("https://user:pass@exemple.ml/")).toThrow(WebhookError);
      expect(validateWebhookUrl("https://hooks.exemple.ml/deme")).toBe("https://hooks.exemple.ml/deme");
    } finally {
      process.env.WEBHOOKS_ALLOW_PRIVATE = saved;
    }
  });

  it("à l'envoi, un nom qui pointe vers une adresse privée est refusé à la connexion", async () => {
    const ep = await createEndpoint(s.admin, { url: `${base}/x`, events: ["ticket.created"] });
    // URL modifiée directement en base (contournement de la validation) : la connexion doit quand même refuser.
    await withTenant(s.tenantId, (tx) => tx.update(webhookEndpoints).set({ url: base.replace("127.0.0.1", "localhost") }).where(eq(webhookEndpoints.id, ep.id)));
    const saved = process.env.WEBHOOKS_ALLOW_PRIVATE;
    delete process.env.WEBHOOKS_ALLOW_PRIVATE;
    try {
      const r = await testEndpoint(s.admin, ep.id);
      expect(r).toEqual({ ok: false, detail: "adresse privée refusée" });
      expect(received).toHaveLength(0);
    } finally {
      process.env.WEBHOOKS_ALLOW_PRIVATE = saved;
      await deleteEndpoint(s.admin, ep.id);
    }
  });

  it("réservé aux administrateurs d'une offre Pro", async () => {
    await expect(createEndpoint(s.agent, { url: `${base}/x`, events: ["ticket.created"] })).rejects.toThrow(WebhookError);
    await getDb().update(tenants).set({ plan: "essentiel" }).where(eq(tenants.id, other.tenantId));
    await expect(createEndpoint(other.admin, { url: `${base}/x`, events: ["ticket.created"] })).rejects.toThrow(WebhookError);
    await expect(createEndpoint(s.admin, { url: `${base}/x`, events: ["inconnu"] })).rejects.toThrow(WebhookError);
  });
});

describe("événements et envois", () => {
  it("envoie les événements abonnés, signés, et seulement ceux-là", async () => {
    const ep = await createEndpoint(s.admin, { url: `${base}/deme`, events: ["ticket.created", "ticket.resolved", "ticket.commented", "survey.answered"] });
    expect(ep.secret).toMatch(/^whsec_/);
    const t = await createTicket(s.requester, { type: "incident", title: "Imprimante en panne" });
    await updateTicket(s.agent, t.id, { assigneeId: s.agent.userId }); // ticket.updated : non abonné
    await addComment(s.agent, t.id, { body: "Toner commandé", isInternal: true });
    await updateTicket(s.agent, t.id, { status: "resolved" });
    await answerSurveyForTicket(s.requester, t.id, 5, "Parfait");
    const r = await deliverDue(s.tenantId);
    expect(r).toEqual({ attempted: 4, delivered: 4 });
    expect(received.map((x) => x.headers["deme-event"])).toEqual(["ticket.created", "ticket.commented", "ticket.resolved", "survey.answered"]);

    const first = received[0];
    const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(first.headers["deme-signature"]))!;
    expect(v1).toBe(sign(ep.secret, Number(ts), first.body));
    const body = JSON.parse(first.body);
    expect(body).toMatchObject({ event: "ticket.created", data: { ticket: { number: t.number, title: "Imprimante en panne" } } });
    expect(JSON.parse(received[1].body).data.comment).toMatchObject({ body: "Toner commandé", internal: true });
    expect(JSON.parse(received[3].body).data).toMatchObject({ rating: 5, via: "web" });
    // Autre structure : rien.
    expect(await deliveries(other.tenantId)).toEqual([]);
    await deleteEndpoint(s.admin, ep.id);
  });

  it("ticket.updated indique les champs modifiés avec l'ancienne valeur", async () => {
    const ep = await createEndpoint(s.admin, { url: `${base}/u`, events: ["ticket.updated"] });
    const t = await createTicket(s.requester, { type: "incident", title: "Écran noir" });
    await updateTicket(s.agent, t.id, { assigneeId: s.agent.userId, impact: 1 });
    await deliverDue(s.tenantId);
    const data = JSON.parse(received[0].body).data;
    expect(data.changes).toMatchObject({ assignee_id: { from: null, to: s.agent.userId }, impact: { from: 2, to: 1 }, status: { from: "new", to: "assigned" } });
    await deleteEndpoint(s.admin, ep.id);
  });

  it("relance avec un délai croissant puis abandonne ; désactive une adresse en échec répété", async () => {
    const ep = await createEndpoint(s.admin, { url: `${base}/ko`, events: ["ticket.created"] });
    mode = "fail";
    await createTicket(s.requester, { type: "incident", title: "Relances" });
    let now = new Date();
    await deliverDue(s.tenantId, undefined, now);
    let [d] = await deliveries(s.tenantId);
    expect(d).toMatchObject({ status: "pending", attempts: 1, responseCode: 500, lastError: "HTTP 500" });
    expect(d.nextAttemptAt.getTime() - now.getTime()).toBe(60_000);
    // Pas encore l'heure : rien n'est renvoyé.
    expect((await deliverDue(s.tenantId, undefined, new Date(now.getTime() + 30_000))).attempted).toBe(0);
    for (let i = 2; i <= MAX_ATTEMPTS; i++) {
      now = new Date(d.nextAttemptAt.getTime() + 1);
      await deliverDue(s.tenantId, undefined, now);
      [d] = await deliveries(s.tenantId);
    }
    expect(d).toMatchObject({ status: "failed", attempts: MAX_ATTEMPTS });

    await withTenant(s.tenantId, (tx) => tx.update(webhookEndpoints).set({ consecutiveFailures: DISABLE_AFTER_FAILURES - 1 }).where(eq(webhookEndpoints.id, ep.id)));
    await createTicket(s.requester, { type: "incident", title: "Dernière goutte" });
    await deliverDue(s.tenantId);
    let [e] = (await listEndpoints(s.admin)).filter((x) => x.id === ep.id);
    expect(e.active).toBe(false);
    expect(e.disabledReason).toContain("HTTP 500");

    // Réactivée après correction : compteur remis à zéro, les nouveaux événements repartent.
    mode = "ok";
    await updateEndpoint(s.admin, ep.id, { active: true });
    [e] = (await listEndpoints(s.admin)).filter((x) => x.id === ep.id);
    expect(e).toMatchObject({ active: true, consecutiveFailures: 0, disabledReason: null });
    expect((await testEndpoint(s.admin, ep.id)).ok).toBe(true);
    expect(received.at(-1)?.headers["deme-event"]).toBe("ping");
  });
});
