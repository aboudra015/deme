import { sql } from "drizzle-orm";
import {
  boolean,
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => "bytea",
});

/*
 * Modèle de données — sprint 0.
 *
 * Deux familles de tables :
 * - Globales (pas de RLS) : `tenants` et les tables d'authentification Better Auth
 *   (`user`, `session`, `account`, `verification`), nécessaires avant de connaître le tenant.
 * - Par tenant (RLS forcée, voir drizzle/0001_rls.sql) : toutes les autres.
 *   Elles portent `tenant_id` et ne sont lisibles qu'à l'intérieur de `withTenant()`.
 */

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

// ─── Organisation ──────────────────────────────────────────────────────────

export const PLANS = ["trial", "free", "essentiel", "pro", "souverain"] as const;
export type Plan = (typeof PLANS)[number];
export const BILLING_STATUSES = ["none", "pending", "active", "past_due", "canceled"] as const;
export type BillingStatus = (typeof BILLING_STATUSES)[number];

export const tenants = pgTable("tenants", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  plan: text("plan", { enum: PLANS }).notNull().default("trial"),
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  timezone: text("timezone").notNull().default("Africa/Bamako"),
  locale: text("locale", { enum: ["fr", "en"] }).notNull().default("fr"),
  // Facturation (sprint 5) — voir src/server/billing/
  billingStatus: text("billing_status", { enum: BILLING_STATUSES }).notNull().default("none"),
  /** Offre choisie, en attente du premier paiement. */
  pendingPlan: text("pending_plan", { enum: PLANS }),
  /** Identifiants de l'abonnement dans Nafa Billing (interne et externe). */
  nafaSubscriptionId: text("nafa_subscription_id"),
  nafaSubscriptionExternalId: text("nafa_subscription_external_id"),
  paidUntil: timestamp("paid_until", { withTimezone: true }),
  trialReminderSentAt: timestamp("trial_reminder_sent_at", { withTimezone: true }),
  /** Enquête de satisfaction envoyée au demandeur à la résolution d'un ticket (sprint 9). */
  csatEnabled: boolean("csat_enabled").notNull().default(true),
  /** Page d'état des services visible sans connexion à /status/<slug> (sprint 9). */
  statusPagePublic: boolean("status_page_public").notNull().default(false),
  ...timestamps,
});

// ─── Authentification (schéma attendu par Better Auth) ─────────────────────

export const ROLES = ["admin", "agent", "requester"] as const;
export type Role = (typeof ROLES)[number];

export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull().default("requester"),
    /** Numéro WhatsApp vérifié, chiffres seuls au format international (ex. 22370000000). */
    phone: text("phone").unique(),
    /** Recevoir les notifications de ses tickets sur WhatsApp (numéro vérifié requis). */
    whatsappNotify: boolean("whatsapp_notify").notNull().default(true),
    /** Vérification en cours : la personne envoie `phone_code` depuis `pending_phone` au numéro WhatsApp de Demè. */
    pendingPhone: text("pending_phone"),
    phoneCode: text("phone_code"),
    phoneCodeExpiresAt: timestamp("phone_code_expires_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("user_tenant_idx").on(t.tenantId)],
);

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (t) => [index("session_user_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    scope: text("scope"),
    password: text("password"),
    ...timestamps,
  },
  (t) => [index("account_user_idx").on(t.userId)],
);

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  ...timestamps,
});

/**
 * Invitations à rejoindre une structure. Table globale (sans RLS) comme `user` : elle est lue
 * par jeton AVANT que l'invité soit connecté. Toute lecture filtre explicitement par tenant ou par jeton.
 * Seule l'empreinte SHA-256 du jeton est stockée.
 */
export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: text("invited_by").references(() => user.id, { onDelete: "set null" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("invitations_tenant_idx").on(t.tenantId)],
);

/** Tables globales qui portent pourtant un tenant_id (filtre explicite obligatoire dans le code). */
export const GLOBAL_TABLES_WITH_TENANT = ["user", "invitations"] as const;

// ─── Tables par tenant (RLS) ───────────────────────────────────────────────

const tenantId = () =>
  uuid("tenant_id")
    .notNull()
    .references(() => tenants.id, { onDelete: "cascade" });

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    ...timestamps,
  },
  (t) => [index("teams_tenant_idx").on(t.tenantId)],
);

export const teamMembers = pgTable(
  "team_members",
  {
    tenantId: tenantId(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.teamId, t.userId] })],
);

export const CATEGORY_KINDS = ["incident", "request", "both"] as const;

export const categories = pgTable(
  "categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    parentId: uuid("parent_id").references((): AnyPgColumn => categories.id, {
      onDelete: "set null",
    }),
    kind: text("kind", { enum: CATEGORY_KINDS }).notNull().default("both"),
    ...timestamps,
  },
  (t) => [index("categories_tenant_idx").on(t.tenantId)],
);

// ─── Tickets (sprint 1) ────────────────────────────────────────────────────

export const TICKET_TYPES = ["incident", "request", "problem", "change"] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

/** Cycle de vie ITIL. Les transitions autorisées sont dans src/server/tickets/rules.ts. */
export const TICKET_STATUSES = [
  "awaiting_approval",
  "new",
  "assigned",
  "in_progress",
  "pending",
  "resolved",
  "closed",
  "cancelled",
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Impact et urgence : 1 = élevé, 2 = moyen, 3 = faible. Priorité : 1 (critique) à 4 (basse). */
export const LEVELS = [1, 2, 3] as const;
export type Level = (typeof LEVELS)[number];
export type Priority = 1 | 2 | 3 | 4;

export const TICKET_CHANNELS = ["portal", "agent", "email", "whatsapp", "api"] as const;
export type TicketChannel = (typeof TICKET_CHANNELS)[number];

/** Types de changement ITIL : standard (pré-approuvé), normal (CAB), urgent (CAB restreint, délai court). */
export const CHANGE_TYPES = ["standard", "normal", "emergency"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export const RISK_LEVELS = ["low", "medium", "high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

/** Dernier numéro de ticket attribué, par structure (numérotation #1, #2… propre à chaque client). */
export const ticketCounters = pgTable("ticket_counters", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  lastNumber: integer("last_number").notNull().default(0),
});

export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    number: integer("number").notNull(),
    type: text("type", { enum: TICKET_TYPES }).notNull(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: TICKET_STATUSES }).notNull().default("new"),
    impact: integer("impact").$type<Level>().notNull().default(2),
    urgency: integer("urgency").$type<Level>().notNull().default(2),
    priority: integer("priority").$type<Priority>().notNull().default(3),
    channel: text("channel", { enum: TICKET_CHANNELS }).notNull().default("portal"),
    /** Clé d'envoi du formulaire : un envoi rejoué (réseau coupé, double clic) ne crée pas de doublon. */
    submissionKey: text("submission_key"),
    requesterId: text("requester_id")
      .notNull()
      .references(() => user.id),
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    // SLA (sprint 3) — voir src/server/sla/
    firstResponseAt: timestamp("first_response_at", { withTimezone: true }),
    responseDueAt: timestamp("response_due_at", { withTimezone: true }),
    resolutionDueAt: timestamp("resolution_due_at", { withTimezone: true }),
    /** Le chrono de résolution est arrêté (ticket « en attente » ou « résolu ») depuis cet instant. */
    slaPausedAt: timestamp("sla_paused_at", { withTimezone: true }),
    /** Minutes ouvrées cumulées en pause, ajoutées à l'échéance de résolution. */
    slaPausedMinutes: integer("sla_paused_minutes").notNull().default(0),
    responseWarnedAt: timestamp("response_warned_at", { withTimezone: true }),
    responseBreachedAt: timestamp("response_breached_at", { withTimezone: true }),
    resolutionWarnedAt: timestamp("resolution_warned_at", { withTimezone: true }),
    resolutionBreachedAt: timestamp("resolution_breached_at", { withTimezone: true }),
    // Sprint 6 — catalogue, problèmes, changements
    /** Incident rattaché à un problème (le ticket parent est de type « problem »). */
    problemId: uuid("problem_id").references((): AnyPgColumn => tickets.id, { onDelete: "set null" }),
    serviceItemId: uuid("service_item_id").references((): AnyPgColumn => serviceItems.id, { onDelete: "set null" }),
    /** Réponses au formulaire du catalogue : { libellé: valeur }. */
    formData: jsonb("form_data").$type<Record<string, string | number | boolean>>(),
    rootCause: text("root_cause"),
    workaround: text("workaround"),
    changeType: text("change_type", { enum: CHANGE_TYPES }),
    risk: text("risk", { enum: RISK_LEVELS }),
    plannedStart: timestamp("planned_start", { withTimezone: true }),
    plannedEnd: timestamp("planned_end", { withTimezone: true }),
    implementationPlan: text("implementation_plan"),
    rollbackPlan: text("rollback_plan"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("tickets_submission_idx").on(t.tenantId, t.submissionKey).where(sql`submission_key is not null`),
    uniqueIndex("tickets_tenant_number_idx").on(t.tenantId, t.number),
    index("tickets_tenant_status_idx").on(t.tenantId, t.status),
    index("tickets_requester_idx").on(t.requesterId),
    index("tickets_assignee_idx").on(t.assigneeId),
  ],
);

export const TICKET_EVENT_TYPES = [
  "created",
  "status_changed",
  "assignee_changed",
  "team_changed",
  "category_changed",
  "priority_changed",
  "commented",
  "attachment_added",
  "sla_warning",
  "sla_breached",
  "rule_applied",
  "asset_linked",
  "asset_unlinked",
  "approval_requested",
  "approved",
  "rejected",
  "problem_linked",
  "resolved_by_problem",
] as const;
export type TicketEventType = (typeof TICKET_EVENT_TYPES)[number];

/** Journal complet et immuable de la vie d'un ticket (qui, quoi, avant, après, quand). */
export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    type: text("type", { enum: TICKET_EVENT_TYPES }).notNull(),
    fromValue: text("from_value"),
    toValue: text("to_value"),
    /** Un événement lié à un commentaire interne n'est pas montré au demandeur. */
    isInternal: boolean("is_internal").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_events_ticket_idx").on(t.ticketId, t.createdAt)],
);

export const ticketComments = pgTable(
  "ticket_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    body: text("body").notNull(),
    isInternal: boolean("is_internal").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_comments_ticket_idx").on(t.ticketId, t.createdAt)],
);

/**
 * Pièces jointes. Stockées en base (bytea) pour le MVP : sauvegardes et isolation RLS incluses.
 * Passage prévu vers un stockage objet (R2) quand les volumes le justifieront — voir docs/decisions/0002.
 */
export const ticketAttachments = pgTable(
  "ticket_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    commentId: uuid("comment_id").references(() => ticketComments.id, { onDelete: "set null" }),
    uploadedBy: text("uploaded_by").references(() => user.id, { onDelete: "set null" }),
    filename: text("filename").notNull(),
    mimeType: text("mime_type").notNull(),
    size: integer("size").notNull(),
    isInternal: boolean("is_internal").notNull().default(false),
    content: bytea("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ticket_attachments_ticket_idx").on(t.ticketId)],
);

// ─── SLA (sprint 3) ────────────────────────────────────────────────────────

/** Calendrier ouvré de la structure (une ligne par structure ; valeurs par défaut si absente). */
export const slaSettings = pgTable("sla_settings", {
  tenantId: uuid("tenant_id")
    .primaryKey()
    .references(() => tenants.id, { onDelete: "cascade" }),
  workdays: integer("workdays").array().notNull().default(sql`'{1,2,3,4,5}'`),
  startMinute: integer("start_minute").notNull().default(480),
  endMinute: integer("end_minute").notNull().default(1020),
  maliHolidays: boolean("mali_holidays").notNull().default(true),
  extraHolidays: text("extra_holidays").array().notNull().default(sql`'{}'`),
  ...timestamps,
});

/** Objectifs de délai par priorité, en minutes ouvrées (ou calendaires si businessHours = false). */
export const slaPolicies = pgTable(
  "sla_policies",
  {
    tenantId: tenantId(),
    priority: integer("priority").$type<Priority>().notNull(),
    responseMinutes: integer("response_minutes").notNull(),
    resolutionMinutes: integer("resolution_minutes").notNull(),
    businessHours: boolean("business_hours").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.priority] })],
);

// ─── Base de connaissances (sprint 4) ──────────────────────────────────────

export const KB_STATUSES = ["draft", "published"] as const;
export type KbStatus = (typeof KB_STATUSES)[number];
/** « public » : visible des demandeurs ; « internal » : agents uniquement (procédures techniques). */
export const KB_AUDIENCES = ["public", "internal"] as const;
export type KbAudience = (typeof KB_AUDIENCES)[number];

export const kbArticles = pgTable(
  "kb_articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    status: text("status", { enum: KB_STATUSES }).notNull().default("draft"),
    audience: text("audience", { enum: KB_AUDIENCES }).notNull().default("public"),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    views: integer("views").notNull().default(0),
    /** Index plein texte (français), titre pondéré plus fort que le contenu. */
    search: tsvector("search").generatedAlwaysAs(
      sql`setweight(to_tsvector('french', coalesce(title, '')), 'A') || setweight(to_tsvector('french', coalesce(body, '')), 'B')`,
    ),
    ...timestamps,
  },
  (t) => [
    index("kb_articles_tenant_idx").on(t.tenantId, t.status),
    index("kb_articles_search_idx").using("gin", t.search),
  ],
);

// ─── Facturation (sprint 5) ────────────────────────────────────────────────

/** Copie locale des factures émises par Nafa Billing (affichage et lien de paiement). */
export const billingInvoices = pgTable(
  "billing_invoices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    nafaInvoiceId: text("nafa_invoice_id").notNull().unique(),
    number: text("number").notNull(),
    status: text("status").notNull(),
    total: integer("total").notNull(),
    currency: text("currency").notNull().default("XOF"),
    paymentUrl: text("payment_url"),
    periodStart: timestamp("period_start", { withTimezone: true }),
    periodEnd: timestamp("period_end", { withTimezone: true }),
    issuedAt: timestamp("issued_at", { withTimezone: true }),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("billing_invoices_tenant_idx").on(t.tenantId)],
);

// ─── Catalogue de services et approbations (sprint 6) ──────────────────────

export const FIELD_TYPES = ["text", "textarea", "number", "date", "select", "checkbox"] as const;
export type FieldType = (typeof FIELD_TYPES)[number];
export type ServiceField = { key: string; label: string; type: FieldType; required: boolean; options?: string[] };

export const serviceItems = pgTable(
  "service_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    categoryId: uuid("category_id").references(() => categories.id, { onDelete: "set null" }),
    teamId: uuid("team_id").references(() => teams.id, { onDelete: "set null" }),
    fields: jsonb("fields").$type<ServiceField[]>().notNull().default(sql`'[]'::jsonb`),
    /** Si renseigné, la demande attend l'accord de cette personne (ex. responsable hiérarchique). */
    approverId: text("approver_id").references(() => user.id, { onDelete: "set null" }),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("service_items_tenant_idx").on(t.tenantId)],
);

export const APPROVAL_STATUSES = ["pending", "approved", "rejected"] as const;
export type ApprovalStatus = (typeof APPROVAL_STATUSES)[number];

/** Accords requis sur un ticket (demande du catalogue, changement soumis au CAB). Tous doivent approuver. */
export const ticketApprovals = pgTable(
  "ticket_approvals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    approverId: text("approver_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status", { enum: APPROVAL_STATUSES }).notNull().default("pending"),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("ticket_approvals_unique_idx").on(t.ticketId, t.approverId),
    index("ticket_approvals_approver_idx").on(t.approverId, t.status),
  ],
);

// ─── Parc informatique (CMDB légère) ───────────────────────────────────────

export const ASSET_TYPES = ["computer", "laptop", "server", "printer", "network", "phone", "monitor", "software", "other"] as const;
export type AssetType = (typeof ASSET_TYPES)[number];
export const ASSET_STATUSES = ["in_use", "in_stock", "maintenance", "retired"] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];
/** Relations de configuration : la source dépend de / est reliée à / est installée sur la cible. */
export const RELATION_KINDS = ["depends_on", "connected_to", "installed_on"] as const;
export type RelationKind = (typeof RELATION_KINDS)[number];

/** Élément de configuration : poste, serveur, imprimante, équipement réseau, logiciel… */
export const assets = pgTable(
  "assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    /** Numéro d'inventaire (étiquette collée sur le matériel). */
    tag: text("tag"),
    name: text("name").notNull(),
    type: text("type", { enum: ASSET_TYPES }).notNull().default("computer"),
    status: text("status", { enum: ASSET_STATUSES }).notNull().default("in_use"),
    serialNumber: text("serial_number"),
    manufacturer: text("manufacturer"),
    model: text("model"),
    location: text("location"),
    assignedToId: text("assigned_to_id").references(() => user.id, { onDelete: "set null" }),
    purchaseDate: date("purchase_date", { mode: "string" }),
    warrantyEnd: date("warranty_end", { mode: "string" }),
    notes: text("notes").notNull().default(""),
    /** Identifiant d'origine (ex. « glpi:Computer:42 ») pour réimporter sans doublon. */
    externalId: text("external_id"),
    ...timestamps,
  },
  (t) => [
    index("assets_tenant_idx").on(t.tenantId),
    uniqueIndex("assets_tag_idx").on(t.tenantId, t.tag).where(sql`tag is not null`),
    uniqueIndex("assets_external_idx").on(t.tenantId, t.externalId).where(sql`external_id is not null`),
    index("assets_assigned_idx").on(t.assignedToId),
  ],
);

export const assetRelations = pgTable(
  "asset_relations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    sourceId: uuid("source_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    targetId: uuid("target_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: RELATION_KINDS }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("asset_relations_unique_idx").on(t.sourceId, t.targetId, t.kind),
    index("asset_relations_target_idx").on(t.targetId),
  ],
);

/** Actifs concernés par un ticket. */
export const ticketAssets = pgTable(
  "ticket_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => assets.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("ticket_assets_unique_idx").on(t.ticketId, t.assetId), index("ticket_assets_asset_idx").on(t.assetId)],
);

// ─── WhatsApp ──────────────────────────────────────────────────────────────

export const WHATSAPP_DIRECTIONS = ["in", "out"] as const;

/**
 * Messages WhatsApp échangés : déduplication des webhooks rejoués, fenêtre de 24 h de service client
 * et rattachement d'une réponse (message cité) au bon ticket.
 */
export const whatsappMessages = pgTable(
  "whatsapp_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    waMessageId: text("wa_message_id").notNull(),
    direction: text("direction", { enum: WHATSAPP_DIRECTIONS }).notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("whatsapp_messages_wa_idx").on(t.tenantId, t.waMessageId),
    index("whatsapp_messages_user_idx").on(t.userId, t.direction, t.createdAt),
  ],
);

// ─── Satisfaction (CSAT) ───────────────────────────────────────────────────

export const SURVEY_CHANNELS = ["web", "whatsapp"] as const;

/** Une enquête par ticket résolu : note de 1 à 5 et commentaire facultatif. */
export const satisfactionSurveys = pgTable(
  "satisfaction_surveys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id, { onDelete: "cascade" }),
    requesterId: text("requester_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** Agent affecté au moment de la résolution (satisfaction par agent). */
    assigneeId: text("assignee_id").references(() => user.id, { onDelete: "set null" }),
    /** Empreinte SHA-256 du jeton du lien de réponse (le jeton lui-même n'est jamais stocké). */
    tokenHash: text("token_hash").notNull(),
    rating: integer("rating"),
    comment: text("comment"),
    answeredVia: text("answered_via", { enum: SURVEY_CHANNELS }),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("satisfaction_ticket_idx").on(t.ticketId),
    uniqueIndex("satisfaction_token_idx").on(t.tokenHash),
    index("satisfaction_tenant_answered_idx").on(t.tenantId, t.answeredAt),
  ],
);

// ─── État des services ─────────────────────────────────────────────────────

/** Effet d'un incident sur les services touchés, du moins grave au plus grave. */
export const SERVICE_STATUSES = ["operational", "maintenance", "degraded", "partial_outage", "major_outage"] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];
export const INCIDENT_STATES = ["investigating", "identified", "monitoring", "resolved"] as const;
export type IncidentState = (typeof INCIDENT_STATES)[number];

/** Services affichés sur la page d'état (messagerie, Internet, logiciel de paie…). */
export const statusServices = pgTable(
  "status_services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("status_services_tenant_idx").on(t.tenantId, t.position)],
);

/** Incident annoncé (ou maintenance planifiée) ; l'état d'un service découle de ses incidents en cours. */
export const statusIncidents = pgTable(
  "status_incidents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    title: text("title").notNull(),
    effect: text("effect", { enum: SERVICE_STATUSES }).notNull().default("degraded"),
    state: text("state", { enum: INCIDENT_STATES }).notNull().default("investigating"),
    serviceIds: jsonb("service_ids").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    /** Ticket interne lié (incident majeur), jamais affiché publiquement. */
    ticketId: uuid("ticket_id").references(() => tickets.id, { onDelete: "set null" }),
    createdById: text("created_by_id").references(() => user.id, { onDelete: "set null" }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("status_incidents_tenant_idx").on(t.tenantId, t.state, t.createdAt)],
);

export const statusIncidentUpdates = pgTable(
  "status_incident_updates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    incidentId: uuid("incident_id")
      .notNull()
      .references(() => statusIncidents.id, { onDelete: "cascade" }),
    state: text("state", { enum: INCIDENT_STATES }).notNull(),
    message: text("message").notNull(),
    authorId: text("author_id").references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("status_updates_incident_idx").on(t.incidentId, t.createdAt)],
);

// ─── API REST ──────────────────────────────────────────────────────────────

export const API_SCOPES = ["read", "write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

/**
 * Clé d'API d'une structure. La clé complète n'est montrée qu'une fois ; on garde son empreinte SHA-256.
 * Elle agit au nom de l'administrateur qui l'a créée (journal des tickets, droits).
 */
export const apiKeys = pgTable(
  "api_keys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    /** Début de la clé, affiché pour la reconnaître (« deme_ab12cd… »). */
    prefix: text("prefix").notNull(),
    keyHash: text("key_hash").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    scope: text("scope", { enum: API_SCOPES }).notNull().default("read"),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("api_keys_hash_idx").on(t.keyHash), index("api_keys_tenant_idx").on(t.tenantId)],
);

// ─── Automatisations ───────────────────────────────────────────────────────

/** Conditions d'une règle : toutes doivent être vraies ; une liste vide ne filtre pas. */
export type RuleConditions = {
  types: string[];
  categoryIds: string[];
  channels: string[];
  /** Mots ou expressions cherchés dans le titre et la description (sans tenir compte des accents ni de la casse). */
  keywords: string[];
};
export const ASSIGN_MODES = ["none", "user", "least_loaded"] as const;
export type AssignMode = (typeof ASSIGN_MODES)[number];

/** Règle de routage appliquée à la création d'un ticket ; la première règle active qui correspond s'applique. */
export const automationRules = pgTable(
  "automation_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    name: text("name").notNull(),
    position: integer("position").notNull().default(0),
    active: boolean("active").notNull().default(true),
    conditions: jsonb("conditions").$type<RuleConditions>().notNull(),
    setTeamId: uuid("set_team_id").references(() => teams.id, { onDelete: "set null" }),
    assignMode: text("assign_mode", { enum: ASSIGN_MODES }).notNull().default("none"),
    setAssigneeId: text("set_assignee_id").references(() => user.id, { onDelete: "set null" }),
    setImpact: integer("set_impact"),
    setUrgency: integer("set_urgency"),
    /** Nombre de tickets routés par la règle (pour juger de son utilité). */
    hits: integer("hits").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("automation_rules_tenant_idx").on(t.tenantId, t.position)],
);

/** Réponse type d'un agent ; variables {demandeur}, {numero}, {titre}, {agent}. */
export const cannedResponses = pgTable(
  "canned_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    /** Statut à appliquer en envoyant la réponse (ex. « en attente » quand on demande une précision). */
    setStatus: text("set_status", { enum: TICKET_STATUSES }),
    uses: integer("uses").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("canned_responses_tenant_idx").on(t.tenantId)],
);

// ─── Webhooks sortants ─────────────────────────────────────────────────────

export const WEBHOOK_EVENTS = ["ticket.created", "ticket.updated", "ticket.commented", "ticket.resolved", "survey.answered"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];
export const DELIVERY_STATUSES = ["pending", "success", "failed"] as const;

export const webhookEndpoints = pgTable(
  "webhook_endpoints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    url: text("url").notNull(),
    description: text("description").notNull().default(""),
    events: jsonb("events").$type<WebhookEvent[]>().notNull(),
    /** Secret de signature (HMAC-SHA256), conservé en clair : il faut pouvoir signer chaque envoi. */
    secret: text("secret").notNull(),
    active: boolean("active").notNull().default(true),
    /** Échecs consécutifs ; l'adresse est désactivée au-delà d'un seuil. */
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    disabledReason: text("disabled_reason"),
    ...timestamps,
  },
  (t) => [index("webhook_endpoints_tenant_idx").on(t.tenantId)],
);

export const webhookDeliveries = pgTable(
  "webhook_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    tenantId: tenantId(),
    endpointId: uuid("endpoint_id")
      .notNull()
      .references(() => webhookEndpoints.id, { onDelete: "cascade" }),
    event: text("event", { enum: WEBHOOK_EVENTS }).notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    status: text("status", { enum: DELIVERY_STATUSES }).notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    responseCode: integer("response_code"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
  },
  (t) => [
    index("webhook_deliveries_due_idx").on(t.status, t.nextAttemptAt),
    index("webhook_deliveries_endpoint_idx").on(t.endpointId, t.createdAt),
  ],
);

/** Tables protégées par la Row-Level Security. Tout ajout ici doit aussi figurer dans une migration RLS. */
export const TENANT_TABLES = [
  "teams",
  "team_members",
  "categories",
  "ticket_counters",
  "tickets",
  "ticket_events",
  "ticket_comments",
  "ticket_attachments",
  "sla_settings",
  "sla_policies",
  "kb_articles",
  "billing_invoices",
  "service_items",
  "ticket_approvals",
  "assets",
  "asset_relations",
  "ticket_assets",
  "whatsapp_messages",
  "satisfaction_surveys",
  "status_services",
  "status_incidents",
  "status_incident_updates",
  "api_keys",
  "automation_rules",
  "canned_responses",
  "webhook_endpoints",
  "webhook_deliveries",
] as const;
