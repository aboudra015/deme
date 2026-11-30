import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { tenants, user } from "@/db/schema";
import { saveAsset } from "@/server/assets";
import { ApiKeyError, createApiKey, listApiKeys, rateLimit, RATE_LIMIT, revokeApiKey } from "@/server/api/keys";
import { openApiSpec } from "@/server/api/openapi";
import {
  addCommentEndpoint,
  createTicketEndpoint,
  getTicketEndpoint,
  listAssetsEndpoint,
  listTicketsEndpoint,
  statusEndpoint,
  updateTicketEndpoint,
} from "@/server/api/v1";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let writeKey: string;
let readKey: string;
let otherKey: string;

const B = "http://localhost:3000/api/v1";
const req = (path: string, key: string | null, init: RequestInit & { json?: unknown } = {}) =>
  new Request(`${B}${path}`, {
    ...init,
    headers: { ...(key ? { authorization: `Bearer ${key}` } : {}), "content-type": "application/json", ...(init.headers ?? {}) },
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body,
  });

beforeAll(async () => {
  s = await makeTenant("API");
  other = await makeTenant("Autre API");
  writeKey = (await createApiKey(s.admin, { name: "Supervision", scope: "write" })).key;
  readKey = (await createApiKey(s.admin, { name: "Tableau de bord", scope: "read" })).key;
  otherKey = (await createApiKey(other.admin, { name: "Autre", scope: "write" })).key;
  await getDb().update(user).set({ email: `sow-${s.tenantId}@exemple.ml` }).where(eq(user.id, s.requester.userId));
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("clés d'API", () => {
  it("sont réservées aux administrateurs d'une offre avec API, et la clé n'est jamais relue", async () => {
    expect(writeKey).toMatch(/^deme_[0-9a-f]{32}_[A-Za-z0-9_-]{43}$/);
    await expect(createApiKey(s.agent, { name: "Agent", scope: "read" })).rejects.toThrow(ApiKeyError);
    const keys = await listApiKeys(s.admin);
    expect(keys.map((k) => k.name).sort()).toEqual(["Supervision", "Tableau de bord"]);
    expect(JSON.stringify(keys)).not.toContain(writeKey.slice(-20));
    expect(keys[0]).not.toHaveProperty("keyHash");
  });

  it("refuse une clé absente, inventée, d'une autre forme ou révoquée", async () => {
    expect((await listTicketsEndpoint(req("/tickets", null))).status).toBe(401);
    expect((await listTicketsEndpoint(req("/tickets", "deme_abc"))).status).toBe(401);
    const forged = writeKey.slice(0, -4) + "AAAA";
    expect((await listTicketsEndpoint(req("/tickets", forged))).status).toBe(401);
    const { id, key } = await createApiKey(s.admin, { name: "Temporaire", scope: "read" });
    expect((await listTicketsEndpoint(req("/tickets", key))).status).toBe(200);
    await revokeApiKey(s.admin, id);
    expect((await listTicketsEndpoint(req("/tickets", key))).status).toBe(401);
  });

  it("cesse de fonctionner si l'offre n'inclut plus l'API", async () => {
    await getDb().update(tenants).set({ plan: "essentiel" }).where(eq(tenants.id, other.tenantId));
    expect((await listTicketsEndpoint(req("/tickets", otherKey))).status).toBe(401);
    await getDb().update(tenants).set({ plan: "trial" }).where(eq(tenants.id, other.tenantId));
  });

  it("limite le débit par clé", () => {
    const now = 1_000_000;
    for (let i = 0; i < RATE_LIMIT.requests; i++) expect(rateLimit("cle-test", now)).toBeNull();
    expect(rateLimit("cle-test", now)).toBeGreaterThan(0);
    expect(rateLimit("cle-test", now + RATE_LIMIT.windowMs)).toBeNull();
  });
});

describe("tickets par l'API", () => {
  it("crée, lit, liste, commente et fait avancer un ticket", async () => {
    const created = await createTicketEndpoint(
      req("/tickets", writeKey, {
        method: "POST",
        json: { title: "Alerte supervision : disque plein sur SRV-01", description: "95 % utilisés", impact: 1, urgency: 2, requester_email: `sow-${s.tenantId}@exemple.ml` },
      }),
    );
    expect(created.status).toBe(201);
    const { data: t } = await created.json();
    expect(t).toMatchObject({ channel: "api", impact: 1, urgency: 2, requester: { name: "Demandeur Sow" }, status: "new" });

    const got = await (await getTicketEndpoint(req(`/tickets/${t.number}`, readKey), String(t.number))).json();
    expect(got.data.title).toBe("Alerte supervision : disque plein sur SRV-01");

    const c = await addCommentEndpoint(req(`/tickets/${t.number}/comments`, writeKey, { method: "POST", json: { body: "Purge lancée", internal: true } }), String(t.number));
    expect(c.status).toBe(201);

    const upd = await updateTicketEndpoint(
      req(`/tickets/${t.number}`, writeKey, { method: "PATCH", json: { assignee_email: s.agent.userId + "@exemple.ml", status: "in_progress" } }),
      String(t.number),
    );
    expect(upd.status).toBe(200);
    expect((await upd.json()).data).toMatchObject({ status: "in_progress", assignee: { name: "Agent Diarra" } });

    const bad = await updateTicketEndpoint(req(`/tickets/${t.number}`, writeKey, { method: "PATCH", json: { status: "closed" } }), String(t.number));
    expect(bad.status).toBe(409);
    const full = await (await getTicketEndpoint(req(`/tickets/${t.number}`, readKey), String(t.number))).json();
    expect(full.data.comments).toEqual([expect.objectContaining({ body: "Purge lancée", internal: true })]);
  });

  it("une clé en lecture seule ne modifie rien ; les données invalides donnent 400 ou 422", async () => {
    expect((await createTicketEndpoint(req("/tickets", readKey, { method: "POST", json: { title: "Non" } }))).status).toBe(403);
    expect((await createTicketEndpoint(req("/tickets", writeKey, { method: "POST", body: "pas du json" }))).status).toBe(400);
    expect((await createTicketEndpoint(req("/tickets", writeKey, { method: "POST", json: { title: "x" } }))).status).toBe(422);
    expect((await createTicketEndpoint(req("/tickets", writeKey, { method: "POST", json: { title: "Inconnu", requester_email: "personne@ailleurs.ml" } }))).status).toBe(422);
    expect((await listTicketsEndpoint(req("/tickets?status=inexistant", readKey))).status).toBe(400);
    expect((await getTicketEndpoint(req("/tickets/999999", readKey), "999999")).status).toBe(404);
  });

  it("Idempotency-Key : la requête rejouée renvoie le même ticket", async () => {
    const send = () =>
      createTicketEndpoint(req("/tickets", writeKey, { method: "POST", json: { title: "Sauvegarde nocturne en échec" }, headers: { "idempotency-key": "nuit-2026-11-30" } }));
    const a = await send();
    const b = await send();
    expect([a.status, b.status]).toEqual([201, 200]);
    expect((await a.json()).data.number).toBe((await b.json()).data.number);
  });

  it("pagine et n'expose jamais les tickets d'une autre structure", async () => {
    for (let i = 0; i < 3; i++) await createTicketEndpoint(req("/tickets", writeKey, { method: "POST", json: { title: `Ticket paginé ${i}` } }));
    const p1 = await (await listTicketsEndpoint(req("/tickets?limit=2", readKey))).json();
    expect(p1.data).toHaveLength(2);
    const p2 = await (await listTicketsEndpoint(req(`/tickets?limit=2&cursor=${p1.next_cursor}`, readKey))).json();
    expect(p2.data[0].number).toBeLessThan(p1.data[1].number);

    const theirs = await (await listTicketsEndpoint(req("/tickets", otherKey))).json();
    expect(theirs.data).toEqual([]);
    const mine = (await (await listTicketsEndpoint(req("/tickets?limit=1", readKey))).json()).data[0];
    expect((await getTicketEndpoint(req(`/tickets/${mine.number}`, otherKey), String(mine.number))).status).toBe(404);
  });
});

describe("parc, état et description de l'API", () => {
  it("liste les actifs et l'état des services", async () => {
    await saveAsset(s.agent, null, { name: "SRV-01", type: "server", status: "in_use", tag: "API-1" });
    const assets = await (await listAssetsEndpoint(req("/assets?q=SRV", readKey))).json();
    expect(assets.data).toEqual([expect.objectContaining({ tag: "API-1", type: "server" })]);
    const status = await (await statusEndpoint(req("/status", readKey))).json();
    expect(status.data.overall).toBe("operational");
  });

  it("décrit chaque route en OpenAPI 3.1", () => {
    const spec = openApiSpec("https://deme.example/api/v1");
    expect(spec.openapi).toBe("3.1.0");
    expect(Object.keys(spec.paths)).toEqual(["/tickets", "/tickets/{number}", "/tickets/{number}/comments", "/assets", "/status"]);
  });
});
