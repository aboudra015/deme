import { createHmac, randomBytes } from "node:crypto";
import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { and, asc, desc, eq, inArray, lte, sql } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import {
  tenants,
  WEBHOOK_EVENTS,
  webhookDeliveries,
  webhookEndpoints,
  type tickets,
  type WebhookEvent,
} from "@/db/schema";
import { features } from "./billing/plans";
import { appUrl } from "./mail/mailer";
import type { Actor } from "./tickets/service";

/**
 * Webhooks sortants (offre Pro) : Demè envoie un POST JSON signé à l'adresse de l'intégration à chaque
 * événement. Échec → nouvelles tentatives espacées (1 min, 5 min, 30 min, 2 h, 6 h) par la tâche planifiée.
 *
 * Signature : en-tête « Deme-Signature: t=<horodatage>,v1=<HMAC-SHA256 hex de `${t}.${corps}`> », secret « whsec_… ».
 * Sécurité (SSRF) : HTTPS obligatoire et refus de toute adresse privée, vérifiée au moment même de la connexion.
 */

export class WebhookError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found" | "private_address") {
    super(code);
    this.name = "WebhookError";
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

export const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
/** Au-delà, l'adresse est désactivée (l'administrateur la réactive après correction). */
export const DISABLE_AFTER_FAILURES = 15;
const TIMEOUT_MS = 10_000;

/** Développement et tests : autorise http:// et les adresses locales (jamais en production). */
const allowPrivate = () => process.env.WEBHOOKS_ALLOW_PRIVATE === "1" && process.env.NODE_ENV !== "production";

// ─── Protection contre les requêtes vers le réseau interne ─────────────────

/** Adresse privée, locale, réservée ou de métadonnées cloud (IPv4, IPv6, IPv4 encapsulée en IPv6). */
export function isPrivateAddress(ip: string): boolean {
  const v4mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (v4mapped) return isPrivateAddress(v4mapped[1]);
  if (isIP(ip) === 4) {
    const [a, b] = ip.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // lien local, métadonnées cloud
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      a >= 224
    );
  }
  if (isIP(ip) === 6) {
    const s = ip.toLowerCase();
    return s === "::" || s === "::1" || s.startsWith("fc") || s.startsWith("fd") || /^fe[89ab]/.test(s) || s.startsWith("ff");
  }
  return true;
}

/** Résolution DNS qui refuse les adresses privées : utilisée par la connexion elle-même (pas de « DNS rebinding »). */
function safeLookup(
  hostname: string,
  options: object,
  callback: (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void,
) {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, []);
    const list = addresses as LookupAddress[];
    if (!allowPrivate() && (list.length === 0 || list.some((a) => isPrivateAddress(a.address)))) {
      return callback(Object.assign(new Error("adresse privée refusée"), { code: "EPRIVATE" }), []);
    }
    if ((options as { all?: boolean }).all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

/** Vérifie la forme de l'adresse (le contrôle des adresses IP se fait à la connexion). */
export function validateWebhookUrl(raw: string): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new WebhookError("invalid");
  }
  const okProtocol = u.protocol === "https:" || (allowPrivate() && u.protocol === "http:");
  if (!okProtocol || u.username || u.password || u.href.length > 500) throw new WebhookError("invalid");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!allowPrivate() && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal") || (isIP(host) && isPrivateAddress(host)))) {
    throw new WebhookError("private_address");
  }
  return u.href;
}

// ─── Gestion des adresses (administrateurs, offre Pro) ─────────────────────

async function requireWebhooks(actor: Actor) {
  if (actor.role !== "admin") throw new WebhookError("forbidden");
  const [t] = await getDb().select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, actor.tenantId));
  if (!t || !features(t.plan).api) throw new WebhookError("forbidden");
}

function checkEvents(events: string[]): WebhookEvent[] {
  const list = [...new Set(events)];
  if (list.length === 0 || list.some((e) => !(WEBHOOK_EVENTS as readonly string[]).includes(e))) throw new WebhookError("invalid");
  return list as WebhookEvent[];
}

const newSecret = () => `whsec_${randomBytes(32).toString("base64url")}`;

export async function createEndpoint(actor: Actor, input: { url: string; description?: string; events: string[] }) {
  await requireWebhooks(actor);
  const url = validateWebhookUrl(input.url);
  const events = checkEvents(input.events);
  const [row] = await withTenant(actor.tenantId, (tx) =>
    tx
      .insert(webhookEndpoints)
      .values({ tenantId: actor.tenantId, url, description: (input.description ?? "").trim().slice(0, 200), events, secret: newSecret() })
      .returning(),
  );
  return row;
}

export async function updateEndpoint(actor: Actor, id: string, input: { url?: string; description?: string; events?: string[]; active?: boolean }) {
  await requireWebhooks(actor);
  if (!isUuid(id)) throw new WebhookError("not_found");
  const patch: Partial<typeof webhookEndpoints.$inferInsert> = { updatedAt: new Date() };
  if (input.url !== undefined) patch.url = validateWebhookUrl(input.url);
  if (input.description !== undefined) patch.description = input.description.trim().slice(0, 200);
  if (input.events !== undefined) patch.events = checkEvents(input.events);
  if (input.active !== undefined) {
    patch.active = input.active;
    // Réactivée après correction : on repart de zéro.
    if (input.active) Object.assign(patch, { consecutiveFailures: 0, disabledReason: null });
  }
  await withTenant(actor.tenantId, async (tx) => {
    const r = await tx.update(webhookEndpoints).set(patch).where(eq(webhookEndpoints.id, id)).returning({ id: webhookEndpoints.id });
    if (!r.length) throw new WebhookError("not_found");
  });
}

export async function rotateSecret(actor: Actor, id: string) {
  await requireWebhooks(actor);
  if (!isUuid(id)) throw new WebhookError("not_found");
  const secret = newSecret();
  await withTenant(actor.tenantId, (tx) => tx.update(webhookEndpoints).set({ secret, updatedAt: new Date() }).where(eq(webhookEndpoints.id, id)));
  return secret;
}

export async function deleteEndpoint(actor: Actor, id: string) {
  await requireWebhooks(actor);
  if (!isUuid(id)) throw new WebhookError("not_found");
  await withTenant(actor.tenantId, (tx) => tx.delete(webhookEndpoints).where(eq(webhookEndpoints.id, id)));
}

/** Adresses et leurs 10 derniers envois (diagnostic). */
export async function listEndpoints(actor: Actor) {
  await requireWebhooks(actor);
  return withTenant(actor.tenantId, async (tx) => {
    const endpoints = await tx.select().from(webhookEndpoints).orderBy(asc(webhookEndpoints.createdAt));
    const deliveries = endpoints.length
      ? await tx
          .select({
            id: webhookDeliveries.id,
            endpointId: webhookDeliveries.endpointId,
            event: webhookDeliveries.event,
            status: webhookDeliveries.status,
            attempts: webhookDeliveries.attempts,
            responseCode: webhookDeliveries.responseCode,
            lastError: webhookDeliveries.lastError,
            createdAt: webhookDeliveries.createdAt,
            nextAttemptAt: webhookDeliveries.nextAttemptAt,
          })
          .from(webhookDeliveries)
          .where(inArray(webhookDeliveries.endpointId, endpoints.map((e) => e.id)))
          .orderBy(desc(webhookDeliveries.createdAt))
          .limit(10 * endpoints.length)
      : [];
    return endpoints.map((e) => ({ ...e, deliveries: deliveries.filter((d) => d.endpointId === e.id).slice(0, 10) }));
  });
}

// ─── Émission et envoi ─────────────────────────────────────────────────────

type Ticket = typeof tickets.$inferSelect;

/** Données d'un ticket transmises aux intégrations (le détail complet est disponible par l'API). */
export function ticketPayload(t: Ticket) {
  return {
    id: t.id,
    number: t.number,
    type: t.type,
    status: t.status,
    priority: t.priority,
    impact: t.impact,
    urgency: t.urgency,
    title: t.title,
    channel: t.channel,
    requester_id: t.requesterId,
    assignee_id: t.assigneeId,
    team_id: t.teamId,
    category_id: t.categoryId,
    created_at: t.createdAt,
    updated_at: t.updatedAt,
    resolved_at: t.resolvedAt,
    url: appUrl(`/app/tickets/${t.number}`),
  };
}

/**
 * Enregistre l'événement pour chaque adresse abonnée puis tente l'envoi aussitôt, sans attendre ni faire
 * échouer l'action en cours. Appelé APRÈS la transaction de l'action (comme les notifications).
 */
export async function emitEvent(tenantId: string, event: WebhookEvent, data: Record<string, unknown>) {
  try {
    const [t] = await getDb().select({ plan: tenants.plan }).from(tenants).where(eq(tenants.id, tenantId));
    if (!t || !features(t.plan).api) return [];
    const ids = await withTenant(tenantId, async (tx) => {
      const endpoints = (await tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.active, true))).filter((e) =>
        e.events.includes(event),
      );
      if (!endpoints.length) return [];
      const rows = await tx
        .insert(webhookDeliveries)
        .values(endpoints.map((e) => ({ tenantId, endpointId: e.id, event, payload: data })))
        .returning({ id: webhookDeliveries.id });
      return rows.map((r) => r.id);
    });
    // En test, les envois sont déclenchés explicitement (deliverDue) pour rester déterministes.
    if (ids.length && process.env.WEBHOOKS_DISPATCH !== "manual") {
      void deliverDue(tenantId, ids).catch((err) => console.error("Envoi de webhook impossible", err));
    }
    return ids;
  } catch (err) {
    console.error("Événement webhook non enregistré", event, err);
    return [];
  }
}

export function sign(secret: string, timestamp: number, body: string) {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** POST HTTP(S) avec la résolution DNS protégée ; ne suit pas les redirections ; réponse ignorée (code seul). */
function post(url: string, headers: Record<string, string>, body: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    // Adresse IP écrite en clair : Node ne fait pas de résolution DNS, on la contrôle ici.
    const literal = u.hostname.replace(/^\[|\]$/g, "");
    if (!allowPrivate() && isIP(literal) && isPrivateAddress(literal)) {
      return reject(Object.assign(new Error("adresse privée refusée"), { code: "EPRIVATE" }));
    }
    const lib = u.protocol === "https:" ? https : http;
    const req = lib.request(
      u,
      { method: "POST", headers: { ...headers, "Content-Length": Buffer.byteLength(body).toString() }, lookup: safeLookup as never, timeout: TIMEOUT_MS },
      (res) => {
        res.resume(); // on ne lit pas le corps de la réponse
        resolve(res.statusCode ?? 0);
      },
    );
    req.on("timeout", () => req.destroy(new Error(`délai dépassé (${TIMEOUT_MS / 1000} s)`)));
    // Limite globale : le délai du socket ne couvre ni la résolution DNS ni une réponse qui traîne.
    const timer = setTimeout(() => req.destroy(new Error(`délai dépassé (${TIMEOUT_MS / 1000} s)`)), TIMEOUT_MS);
    req.on("close", () => clearTimeout(timer));
    req.on("error", reject);
    req.end(body);
  });
}

/**
 * Envoie les livraisons dues d'une structure (ou celles indiquées). Une livraison réussie (2xx) est close ;
 * sinon elle est reprogrammée, puis marquée en échec après MAX_ATTEMPTS tentatives.
 */
export async function deliverDue(tenantId: string, ids?: string[], now = new Date()) {
  const due = await withTenant(tenantId, (tx) =>
    tx
      .select({ d: webhookDeliveries, e: webhookEndpoints })
      .from(webhookDeliveries)
      .innerJoin(webhookEndpoints, eq(webhookEndpoints.id, webhookDeliveries.endpointId))
      .where(
        and(
          eq(webhookDeliveries.status, "pending"),
          ids ? inArray(webhookDeliveries.id, ids) : lte(webhookDeliveries.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(webhookDeliveries.nextAttemptAt))
      .limit(100),
  );
  let delivered = 0;
  for (const { d, e } of due) {
    if (!e.active) continue;
    const timestamp = Math.floor(now.getTime() / 1000);
    const body = JSON.stringify({ id: d.id, event: d.event, created_at: d.createdAt, data: d.payload });
    let code: number | null = null;
    let error: string | null = null;
    try {
      code = await post(
        e.url,
        {
          "Content-Type": "application/json",
          "User-Agent": "Deme-Webhooks/1.0",
          "Deme-Event": d.event,
          "Deme-Delivery": d.id,
          "Deme-Signature": `t=${timestamp},v1=${sign(e.secret, timestamp, body)}`,
        },
        body,
      );
      if (code < 200 || code >= 300) error = `HTTP ${code}`;
    } catch (err) {
      const c = (err as { code?: string }).code;
      error = c === "EPRIVATE" ? "adresse privée refusée" : ((err as Error).message ?? "erreur réseau").slice(0, 300);
    }
    const attempts = d.attempts + 1;
    await withTenant(tenantId, async (tx) => {
      if (!error) {
        delivered++;
        await tx
          .update(webhookDeliveries)
          .set({ status: "success", attempts, responseCode: code, lastError: null, deliveredAt: new Date() })
          .where(eq(webhookDeliveries.id, d.id));
        await tx.update(webhookEndpoints).set({ consecutiveFailures: 0 }).where(eq(webhookEndpoints.id, e.id));
        return;
      }
      const giveUp = attempts >= MAX_ATTEMPTS;
      await tx
        .update(webhookDeliveries)
        .set({
          status: giveUp ? "failed" : "pending",
          attempts,
          responseCode: code,
          lastError: error,
          nextAttemptAt: giveUp ? d.nextAttemptAt : new Date(now.getTime() + RETRY_DELAYS_MS[attempts - 1]),
        })
        .where(eq(webhookDeliveries.id, d.id));
      const [ep] = await tx
        .update(webhookEndpoints)
        .set({ consecutiveFailures: sql`${webhookEndpoints.consecutiveFailures} + 1` })
        .where(eq(webhookEndpoints.id, e.id))
        .returning({ failures: webhookEndpoints.consecutiveFailures });
      if (ep && ep.failures >= DISABLE_AFTER_FAILURES) {
        await tx
          .update(webhookEndpoints)
          .set({ active: false, disabledReason: `${DISABLE_AFTER_FAILURES} échecs consécutifs (${error})` })
          .where(eq(webhookEndpoints.id, e.id));
      }
    });
  }
  return { attempted: due.length, delivered };
}

/** Tâche planifiée : relances dues pour toutes les structures. */
export async function deliverAllDue(now = new Date()) {
  const ids = (await getDb().select({ id: tenants.id }).from(tenants)).map((t) => t.id);
  let attempted = 0;
  let delivered = 0;
  for (const id of ids) {
    const r = await deliverDue(id, undefined, now);
    attempted += r.attempted;
    delivered += r.delivered;
  }
  return { attempted, delivered };
}

/** Envoi de test depuis l'interface (événement « ping »), sans enregistrement. */
export async function testEndpoint(actor: Actor, id: string): Promise<{ ok: boolean; detail: string }> {
  await requireWebhooks(actor);
  if (!isUuid(id)) throw new WebhookError("not_found");
  const [e] = await withTenant(actor.tenantId, (tx) => tx.select().from(webhookEndpoints).where(eq(webhookEndpoints.id, id)));
  if (!e) throw new WebhookError("not_found");
  const timestamp = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ id: `ping-${crypto.randomUUID()}`, event: "ping", created_at: new Date(), data: {} });
  try {
    const code = await post(
      e.url,
      {
        "Content-Type": "application/json",
        "User-Agent": "Deme-Webhooks/1.0",
        "Deme-Event": "ping",
        "Deme-Signature": `t=${timestamp},v1=${sign(e.secret, timestamp, body)}`,
      },
      body,
    );
    return { ok: code >= 200 && code < 300, detail: `HTTP ${code}` };
  } catch (err) {
    return { ok: false, detail: (err as { code?: string }).code === "EPRIVATE" ? "adresse privée refusée" : (err as Error).message };
  }
}
