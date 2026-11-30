import { eq } from "drizzle-orm";
import { getDb, withTenant } from "@/db/client";
import { assets, user, type AssetStatus, type AssetType } from "@/db/schema";
import { AssetError, normalizeAsset } from "./assets";
import { isStaff } from "./tickets/rules";
import type { Actor } from "./tickets/service";

/**
 * Import du parc depuis GLPI : export CSV d'une liste GLPI (Parc > Ordinateurs, Imprimantes… > « Exporter en CSV »),
 * en-têtes français ou anglais. Réimporter le même fichier met à jour les actifs au lieu de les dupliquer
 * (rapprochement par ID GLPI, puis numéro d'inventaire, puis numéro de série).
 */

import { GLPI_KINDS, type GlpiKind } from "./glpi-kinds";
export { GLPI_KINDS, type GlpiKind };

export const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

/** Décode un fichier en UTF-8 et retombe sur Windows-1252 (exports Excel / anciens GLPI). */
export function decodeCsv(buf: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
  } catch {
    return new TextDecoder("windows-1252").decode(buf);
  }
}

/** Analyse CSV (guillemets, retours à la ligne dans les cellules, séparateur ; , ou tabulation détecté). */
export function parseCsv(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const count = (c: string) => firstLine.split(c).length - 1;
  const sep = [";", ",", "\t"].sort((a, b) => count(b) - count(a))[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((x) => x.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== "")) rows.push(row);
  return rows;
}

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[’']/g, " ")
    .replace(/\s+/g, " ")
    .trim();

type Column = "id" | "name" | "tag" | "serial" | "manufacturer" | "model" | "type" | "status" | "location" | "user" | "purchase" | "warranty" | "comment";

/** En-têtes GLPI reconnus (fr / en), comparés sans accents ni casse. */
const HEADERS: Record<Column, string[]> = {
  id: ["id"],
  name: ["nom", "name"],
  tag: ["numero d inventaire", "inventory number", "inventaire"],
  serial: ["numero de serie", "serial number", "serial"],
  manufacturer: ["fabricant", "manufacturer", "editeur", "publisher"],
  model: ["modele", "model"],
  type: ["type"],
  status: ["statut", "status"],
  location: ["lieu", "location"],
  user: ["utilisateur", "user", "usager", "alternate username"],
  purchase: ["date d achat", "date of purchase", "purchase date"],
  warranty: ["date de fin de garantie", "date d expiration de la garantie", "fin de garantie", "warranty expiration date", "warranty end"],
  comment: ["commentaires", "comments", "commentaire"],
};

export function mapHeaders(header: string[]) {
  const map: Partial<Record<Column, number>> = {};
  header.forEach((h, i) => {
    const n = norm(h);
    for (const [col, names] of Object.entries(HEADERS) as [Column, string[]][]) {
      if (map[col] === undefined && names.includes(n)) map[col] = i;
    }
  });
  return map;
}

export function mapStatus(v: string): AssetStatus {
  const s = norm(v);
  if (!s) return "in_use";
  if (/stock|reserve|disponible|available/.test(s)) return "in_stock";
  if (/repar|maintenance|panne|broken|repair/.test(s)) return "maintenance";
  if (/rebut|retir|hors service|reforme|vol|perdu|retired|scrap|disposed|stolen|lost/.test(s)) return "retired";
  return "in_use";
}

export function mapType(kind: GlpiKind, glpiType: string): AssetType {
  const s = norm(glpiType);
  if (kind === "computer") {
    if (/portable|laptop|notebook|ultrabook/.test(s)) return "laptop";
    if (/serveur|server/.test(s)) return "server";
    return "computer";
  }
  return kind;
}

/** Dates GLPI : AAAA-MM-JJ (éventuellement avec l'heure), JJ-MM-AAAA ou JJ/MM/AAAA. */
export function parseGlpiDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{2})[-/.](\d{2})[-/.](\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

export type ImportReport = {
  created: number;
  updated: number;
  errors: { line: number; reason: "missing_name" | "invalid" | "duplicate_in_file" }[];
  unmatchedUsers: string[];
  dryRun: boolean;
};

export async function importGlpiCsv(actor: Actor, text: string, opts: { kind: GlpiKind; dryRun: boolean }): Promise<ImportReport> {
  if (!isStaff(actor.role)) throw new AssetError("forbidden");
  if (!GLPI_KINDS.includes(opts.kind)) throw new AssetError("invalid");
  const rows = parseCsv(text);
  if (rows.length < 2 || rows.length - 1 > MAX_IMPORT_ROWS) throw new AssetError("invalid");
  const cols = mapHeaders(rows[0]);
  if (cols.name === undefined) throw new AssetError("invalid");
  const get = (r: string[], c: Column) => (cols[c] === undefined ? "" : (r[cols[c]!] ?? "").trim());

  // Utilisateurs de la structure (table globale : filtre explicite par tenant).
  const members = await getDb().select({ id: user.id, name: user.name, email: user.email }).from(user).where(eq(user.tenantId, actor.tenantId));
  const byKey = new Map<string, string>();
  for (const m of members) {
    const n = norm(m.name);
    byKey.set(n, m.id);
    byKey.set(n.split(" ").reverse().join(" "), m.id); // GLPI affiche souvent « NOM Prénom »
    byKey.set(norm(m.email), m.id);
    byKey.set(norm(m.email.split("@")[0]), m.id);
  }
  const unmatched = new Set<string>();

  const report: ImportReport = { created: 0, updated: 0, errors: [], unmatchedUsers: [], dryRun: opts.dryRun };

  await withTenant(actor.tenantId, async (tx) => {
    const existing = await tx
      .select({ id: assets.id, tag: assets.tag, serial: assets.serialNumber, externalId: assets.externalId })
      .from(assets);
    const byExternal = new Map(existing.filter((e) => e.externalId).map((e) => [e.externalId!, e.id]));
    const byTag = new Map(existing.filter((e) => e.tag).map((e) => [e.tag!.toLowerCase(), e.id]));
    const bySerial = new Map(existing.filter((e) => e.serial).map((e) => [e.serial!.toLowerCase(), e.id]));
    const extOf = new Map<string, string | null>(existing.map((e) => [e.id, e.externalId]));
    // Un actif trouvé par inventaire ou série n'est retenu que s'il ne vient pas d'un autre objet GLPI.
    const compatible = (id: string | undefined) => (id && (!externalId || !extOf.get(id) || extOf.get(id) === externalId) ? id : null);
    let externalId: string | null = null;
    const seen = new Set<string>();

    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const line = i + 1;
      const name = get(r, "name");
      if (!name) {
        report.errors.push({ line, reason: "missing_name" });
        continue;
      }
      const glpiId = get(r, "id");
      externalId = glpiId ? `glpi:${opts.kind}:${glpiId}` : null;
      const tag = get(r, "tag") || null;
      const serial = get(r, "serial") || null;
      const key = externalId ?? (tag ? `tag:${tag.toLowerCase()}` : serial ? `sn:${serial.toLowerCase()}` : `name:${name}:${line}`);
      if (seen.has(key)) {
        report.errors.push({ line, reason: "duplicate_in_file" });
        continue;
      }
      seen.add(key);

      const userValue = get(r, "user");
      let assignedToId: string | null = null;
      if (userValue) {
        assignedToId = byKey.get(norm(userValue)) ?? null;
        if (!assignedToId) unmatched.add(userValue);
      }

      let values;
      try {
        values = normalizeAsset({
          name,
          tag,
          serialNumber: serial,
          manufacturer: get(r, "manufacturer"),
          model: get(r, "model"),
          location: get(r, "location"),
          type: mapType(opts.kind, get(r, "type")),
          status: mapStatus(get(r, "status")),
          assignedToId,
          purchaseDate: parseGlpiDate(get(r, "purchase")),
          warrantyEnd: parseGlpiDate(get(r, "warranty")),
          notes: get(r, "comment"),
        });
      } catch {
        report.errors.push({ line, reason: "invalid" });
        continue;
      }

      const matchId =
        (externalId && byExternal.get(externalId)) ||
        (tag && compatible(byTag.get(tag.toLowerCase()))) ||
        (serial && compatible(bySerial.get(serial.toLowerCase()))) ||
        null;

      if (matchId) {
        if (!opts.dryRun) {
          // Les notes saisies dans Demè ne sont pas écrasées par un import vide.
          const { notes, tag: newTag, ...rest } = values;
          // Numéro d'inventaire repris seulement s'il n'appartient pas à un autre actif.
          const owner = newTag ? byTag.get(newTag.toLowerCase()) : undefined;
          const tagUpdate = newTag && (!owner || owner === matchId) ? { tag: newTag } : {};
          await tx
            .update(assets)
            .set({ ...rest, ...tagUpdate, ...(notes ? { notes } : {}), externalId: externalId ?? undefined, updatedAt: new Date() })
            .where(eq(assets.id, matchId));
          if ("tag" in tagUpdate) byTag.set(newTag!.toLowerCase(), matchId);
        } else if (values.tag && !byTag.has(values.tag.toLowerCase())) {
          byTag.set(values.tag.toLowerCase(), matchId);
        }
        if (externalId) {
          extOf.set(matchId, externalId);
          byExternal.set(externalId, matchId);
        }
        report.updated++;
      } else {
        // Un numéro d'inventaire déjà pris par un autre actif du fichier : on l'abandonne plutôt que d'échouer.
        const tagFree = values.tag && !byTag.has(values.tag.toLowerCase());
        let newId = `simulation:${line}`;
        if (!opts.dryRun) {
          const [row] = await tx
            .insert(assets)
            .values({ ...values, tag: tagFree ? values.tag : null, externalId, tenantId: actor.tenantId })
            .returning({ id: assets.id });
          newId = row.id;
        }
        extOf.set(newId, externalId);
        if (externalId) byExternal.set(externalId, newId);
        if (tagFree) byTag.set(values.tag!.toLowerCase(), newId);
        if (serial) bySerial.set(serial.toLowerCase(), newId);
        report.created++;
      }
    }
  });

  report.unmatchedUsers = [...unmatched].slice(0, 20);
  return report;
}
