import { and, asc, eq } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { categories, FIELD_TYPES, serviceItems, teams, user, type FieldType, type ServiceField } from "@/db/schema";
import { isStaff } from "./tickets/rules";
import { createTicket, TicketError, type Actor, type FileInput } from "./tickets/service";

/**
 * Catalogue de services : demandes standardisées (nouveau poste, accès, logiciel…) avec un formulaire
 * propre à chacune et, si besoin, l'accord d'un responsable avant traitement.
 */

export class CatalogError extends Error {
  constructor(public code: "forbidden" | "invalid" | "not_found") {
    super(code);
  }
}

const isUuid = (v: unknown): v is string =>
  typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

const TYPE_ALIASES: Record<string, FieldType> = {
  texte: "text",
  text: "text",
  "texte long": "textarea",
  textarea: "textarea",
  nombre: "number",
  number: "number",
  date: "date",
  liste: "select",
  select: "select",
  case: "checkbox",
  checkbox: "checkbox",
};

const slug = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "champ";

/**
 * Champs du formulaire décrits en texte, un par ligne :
 *   Libellé | type | obligatoire | option 1, option 2
 * Types : texte, texte long, nombre, date, liste, case. Exemple :
 *   Nom du nouvel arrivant | texte | obligatoire
 *   Service | liste | obligatoire | Comptabilité, RH, Commercial
 */
export function parseFields(text: string): ServiceField[] {
  const fields: ServiceField[] = [];
  const keys = new Set<string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [label, type = "texte", flag = "", opts = ""] = line.split("|").map((p) => p.trim());
    if (!label || label.length > 120) throw new CatalogError("invalid");
    const t = TYPE_ALIASES[type.toLowerCase()];
    if (!t) throw new CatalogError("invalid");
    let key = slug(label);
    while (keys.has(key)) key += "_";
    keys.add(key);
    const options = opts
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean)
      .slice(0, 50);
    if (t === "select" && options.length === 0) throw new CatalogError("invalid");
    fields.push({
      key,
      label,
      type: t,
      required: /^(obligatoire|required|oui|\*)$/i.test(flag),
      ...(t === "select" ? { options } : {}),
    });
  }
  if (fields.length > 30) throw new CatalogError("invalid");
  return fields;
}

const TYPE_NAMES: Record<FieldType, string> = {
  text: "texte",
  textarea: "texte long",
  number: "nombre",
  date: "date",
  select: "liste",
  checkbox: "case",
};

export function formatFields(fields: ServiceField[]): string {
  return fields
    .map((f) =>
      [f.label, TYPE_NAMES[f.type], f.required ? "obligatoire" : "", f.options?.join(", ") ?? ""]
        .join(" | ")
        .replace(/( \| )+$/, ""),
    )
    .join("\n");
}

export async function listServiceItems(actor: Actor, opts: { includeInactive?: boolean } = {}) {
  const all = opts.includeInactive && isStaff(actor.role);
  return withTenant(actor.tenantId, (tx) =>
    tx
      .select({
        id: serviceItems.id,
        name: serviceItems.name,
        description: serviceItems.description,
        active: serviceItems.active,
        requiresApproval: serviceItems.approverId,
        categoryName: categories.name,
      })
      .from(serviceItems)
      .leftJoin(categories, eq(categories.id, serviceItems.categoryId))
      .where(all ? undefined : eq(serviceItems.active, true))
      .orderBy(asc(serviceItems.name)),
  );
}

export async function getServiceItem(actor: Actor, id: string) {
  if (!isUuid(id)) throw new CatalogError("not_found");
  const [item] = await withTenant(actor.tenantId, (tx) =>
    tx
      .select()
      .from(serviceItems)
      .where(and(eq(serviceItems.id, id), isStaff(actor.role) ? undefined : eq(serviceItems.active, true))),
  );
  if (!item) throw new CatalogError("not_found");
  return item;
}

export type ServiceItemInput = {
  name: string;
  description: string;
  fieldsText: string;
  categoryId?: string | null;
  teamId?: string | null;
  approverId?: string | null;
  active: boolean;
};

/** Création / modification d'un service (administrateur). */
export async function saveServiceItem(actor: Actor, id: string | null, input: ServiceItemInput) {
  if (actor.role !== "admin") throw new CatalogError("forbidden");
  const name = input.name?.trim() ?? "";
  if (name.length < 3 || name.length > 120 || (input.description ?? "").length > 5000) throw new CatalogError("invalid");
  const fields = parseFields(input.fieldsText ?? "");
  if (input.approverId) {
    const [u] = await getDb()
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, input.approverId), eq(user.tenantId, actor.tenantId)));
    if (!u) throw new CatalogError("invalid");
  }
  return withTenant(actor.tenantId, async (tx) => {
    if (input.categoryId) {
      if (!isUuid(input.categoryId)) throw new CatalogError("invalid");
      const [c] = await tx.select({ id: categories.id }).from(categories).where(eq(categories.id, input.categoryId));
      if (!c) throw new CatalogError("invalid");
    }
    if (input.teamId) {
      if (!isUuid(input.teamId)) throw new CatalogError("invalid");
      const [t] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, input.teamId));
      if (!t) throw new CatalogError("invalid");
    }
    const values = {
      name,
      description: input.description?.trim() ?? "",
      fields,
      categoryId: input.categoryId || null,
      teamId: input.teamId || null,
      approverId: input.approverId || null,
      active: input.active,
    };
    if (id) {
      if (!isUuid(id)) throw new CatalogError("not_found");
      const [row] = await tx.update(serviceItems).set(values).where(eq(serviceItems.id, id)).returning();
      if (!row) throw new CatalogError("not_found");
      return row;
    }
    const [row] = await tx.insert(serviceItems).values({ ...values, tenantId: actor.tenantId }).returning();
    return row;
  });
}

/** Valide les réponses au formulaire d'un service. */
export function validateAnswers(fields: ServiceField[], raw: Record<string, unknown>) {
  const answers: Record<string, string | number | boolean> = {};
  for (const f of fields) {
    const v = raw[f.key];
    const str = typeof v === "string" ? v.trim() : "";
    if (f.type === "checkbox") {
      const checked = v === true || v === "on" || v === "true";
      if (f.required && !checked) throw new CatalogError("invalid");
      answers[f.label] = checked;
      continue;
    }
    if (!str) {
      if (f.required) throw new CatalogError("invalid");
      continue;
    }
    if (str.length > 5000) throw new CatalogError("invalid");
    if (f.type === "number") {
      const n = Number(str.replace(",", "."));
      if (!Number.isFinite(n)) throw new CatalogError("invalid");
      answers[f.label] = n;
    } else if (f.type === "date") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) throw new CatalogError("invalid");
      answers[f.label] = str;
    } else if (f.type === "select") {
      if (!f.options?.includes(str)) throw new CatalogError("invalid");
      answers[f.label] = str;
    } else {
      answers[f.label] = str;
    }
  }
  return answers;
}

/** Demande depuis le catalogue : un ticket « demande », formulaire en pièce, accord du responsable si prévu. */
export async function submitServiceRequest(
  actor: Actor,
  itemId: string,
  raw: Record<string, unknown>,
  attachments: FileInput[] = [],
) {
  const item = await getServiceItem(actor, itemId);
  if (!item.active) throw new CatalogError("not_found");
  const answers = validateAnswers(item.fields, raw);
  const lines = Object.entries(answers).map(([k, v]) => `${k} : ${v === true ? "oui" : v === false ? "non" : v}`);
  const comment = typeof raw.comment === "string" ? raw.comment.trim().slice(0, 5000) : "";
  try {
    return await createTicket(
      actor,
      {
        type: "request",
        title: item.name,
        description: [...lines, ...(comment ? ["", comment] : [])].join("\n"),
        categoryId: item.categoryId,
        urgency: 2,
        attachments,
      },
      {
        teamId: item.teamId,
        serviceItemId: item.id,
        formData: answers,
        approverIds: item.approverId && item.approverId !== actor.userId ? [item.approverId] : [],
      },
    );
  } catch (err) {
    if (err instanceof TicketError && err.code === "invalid") throw new CatalogError("invalid");
    throw err;
  }
}

export const ALL_FIELD_TYPES = FIELD_TYPES;
