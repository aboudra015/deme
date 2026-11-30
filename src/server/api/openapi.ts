import { ASSET_STATUSES, ASSET_TYPES, INCIDENT_STATES, SERVICE_STATUSES, TICKET_CHANNELS, TICKET_STATUSES, TICKET_TYPES } from "@/db/schema";
import { RATE_LIMIT } from "./keys";

/** Description OpenAPI 3.1 de l'API v1, construite à partir des énumérations du schéma (toujours à jour). */
export function openApiSpec(serverUrl: string) {
  const error = { $ref: "#/components/responses/Error" };
  const person = {
    type: ["object", "null"],
    properties: { id: { type: "string" }, name: { type: "string" }, email: { type: "string", format: "email" } },
  };
  const level = { type: "integer", enum: [1, 2, 3], description: "1 = élevé, 2 = moyen, 3 = faible" };
  const number = { name: "number", in: "path", required: true, schema: { type: "integer", minimum: 1 }, description: "Numéro du ticket (#42 → 42)" };
  return {
    openapi: "3.1.0",
    info: {
      title: "API Demè",
      version: "1.0.0",
      description: `API REST du service desk Demè (offre Pro). Clé à créer dans Paramètres > API, à envoyer dans l'en-tête « Authorization: Bearer deme_… ». Limite : ${RATE_LIMIT.requests} requêtes par minute et par clé (réponse 429 avec Retry-After). Dates au format ISO 8601 (UTC).`,
    },
    servers: [{ url: serverUrl }],
    security: [{ bearer: [] }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Clé d'API Demè (deme_…)" } },
      responses: {
        Error: {
          description: "Erreur",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } },
              },
            },
          },
        },
      },
      schemas: {
        Ticket: {
          type: "object",
          properties: {
            id: { type: "string", format: "uuid" },
            number: { type: "integer" },
            type: { type: "string", enum: [...TICKET_TYPES] },
            status: { type: "string", enum: [...TICKET_STATUSES] },
            priority: { type: "integer", enum: [1, 2, 3, 4, 5] },
            impact: level,
            urgency: level,
            title: { type: "string" },
            description: { type: "string" },
            channel: { type: "string", enum: [...TICKET_CHANNELS] },
            requester: person,
            assignee: person,
            team_id: { type: ["string", "null"] },
            category_id: { type: ["string", "null"] },
            response_due_at: { type: ["string", "null"], format: "date-time" },
            resolution_due_at: { type: ["string", "null"], format: "date-time" },
            resolved_at: { type: ["string", "null"], format: "date-time" },
            created_at: { type: "string", format: "date-time" },
            updated_at: { type: "string", format: "date-time" },
            url: { type: "string", format: "uri" },
          },
        },
        Asset: {
          type: "object",
          properties: {
            id: { type: "string" },
            tag: { type: ["string", "null"] },
            name: { type: "string" },
            type: { type: "string", enum: [...ASSET_TYPES] },
            status: { type: "string", enum: [...ASSET_STATUSES] },
            serial_number: { type: ["string", "null"] },
            manufacturer: { type: ["string", "null"] },
            model: { type: ["string", "null"] },
            location: { type: ["string", "null"] },
            assigned_to: { type: ["string", "null"] },
            warranty_end: { type: ["string", "null"], format: "date" },
            updated_at: { type: "string", format: "date-time" },
          },
        },
      },
    },
    paths: {
      "/tickets": {
        get: {
          summary: "Lister les tickets (du plus récent au plus ancien)",
          parameters: [
            { name: "status", in: "query", schema: { type: "string" }, description: `Un ou plusieurs statuts séparés par des virgules : ${TICKET_STATUSES.join(", ")}` },
            { name: "type", in: "query", schema: { type: "string", enum: [...TICKET_TYPES] } },
            { name: "updated_since", in: "query", schema: { type: "string", format: "date-time" } },
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
            { name: "cursor", in: "query", schema: { type: "string" }, description: "Valeur next_cursor de la page précédente" },
          ],
          responses: {
            200: {
              description: "Une page de tickets",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { data: { type: "array", items: { $ref: "#/components/schemas/Ticket" } }, next_cursor: { type: ["string", "null"] } },
                  },
                },
              },
            },
            401: error,
            429: error,
          },
        },
        post: {
          summary: "Créer un ticket (clé en écriture)",
          parameters: [
            { name: "Idempotency-Key", in: "header", schema: { type: "string" }, description: "Rejouer la même clé renvoie le ticket déjà créé (200)" },
          ],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title"],
                  properties: {
                    type: { type: "string", enum: TICKET_TYPES.filter((t) => t !== "change"), default: "incident" },
                    title: { type: "string", minLength: 3, maxLength: 200 },
                    description: { type: "string" },
                    impact: level,
                    urgency: level,
                    requester_email: { type: "string", format: "email", description: "Membre de la structure ; par défaut, le propriétaire de la clé" },
                    assignee_email: { type: "string", format: "email" },
                    team_id: { type: "string" },
                    category_id: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            201: { description: "Ticket créé", content: { "application/json": { schema: { type: "object", properties: { data: { $ref: "#/components/schemas/Ticket" } } } } } },
            200: { description: "Ticket déjà créé avec cette Idempotency-Key" },
            401: error,
            403: error,
            422: error,
          },
        },
      },
      "/tickets/{number}": {
        get: { summary: "Un ticket et ses commentaires", parameters: [number], responses: { 200: { description: "Ticket" }, 404: error } },
        patch: {
          summary: "Modifier le statut, l'agent, l'impact ou l'urgence (clé en écriture)",
          parameters: [number],
          requestBody: {
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    status: { type: "string", enum: [...TICKET_STATUSES] },
                    assignee_email: { type: ["string", "null"], format: "email" },
                    impact: level,
                    urgency: level,
                  },
                },
              },
            },
          },
          responses: { 200: { description: "Ticket modifié" }, 409: error, 422: error },
        },
      },
      "/tickets/{number}/comments": {
        post: {
          summary: "Ajouter un commentaire ou une note interne (clé en écriture)",
          parameters: [number],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object", required: ["body"], properties: { body: { type: "string" }, internal: { type: "boolean", default: false } } },
              },
            },
          },
          responses: { 201: { description: "Commentaire ajouté" }, 404: error, 409: error },
        },
      },
      "/assets": {
        get: {
          summary: "Lister le parc (hors actifs retirés, sauf status=retired)",
          parameters: [
            { name: "q", in: "query", schema: { type: "string" } },
            { name: "type", in: "query", schema: { type: "string", enum: [...ASSET_TYPES] } },
            { name: "status", in: "query", schema: { type: "string", enum: [...ASSET_STATUSES] } },
          ],
          responses: {
            200: { description: "Actifs", content: { "application/json": { schema: { type: "object", properties: { data: { type: "array", items: { $ref: "#/components/schemas/Asset" } } } } } } },
          },
        },
      },
      "/status": {
        get: {
          summary: "État des services et incidents en cours",
          description: `États possibles : ${SERVICE_STATUSES.join(", ")} ; étapes d'un incident : ${INCIDENT_STATES.join(", ")}.`,
          responses: { 200: { description: "État" } },
        },
      },
    },
  };
}
