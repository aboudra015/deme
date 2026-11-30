import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, withTenant } from "@/db/client";
import { assets, ticketEvents } from "@/db/schema";
import {
  addRelation,
  AssetError,
  deleteAsset,
  getAsset,
  linkAsset,
  listAssets,
  myAssets,
  saveAsset,
  ticketAssetsFor,
  unlinkAsset,
  type AssetInput,
} from "@/server/assets";
import { decodeCsv, importGlpiCsv, mapStatus, mapType, parseCsv, parseGlpiDate } from "@/server/glpi-import";
import { createTicket } from "@/server/tickets/service";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;

beforeAll(async () => {
  s = await makeTenant("Parc");
  other = await makeTenant("Autre parc");
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

const pc = (over: Partial<AssetInput> = {}): AssetInput => ({ name: "PC Comptabilité", type: "computer", status: "in_use", ...over });

describe("parc : actifs", () => {
  it("crée, liste, filtre et refuse les doublons d'inventaire", async () => {
    const { id } = await saveAsset(s.agent, null, pc({ tag: "INV-001", serialNumber: "SN-AAA", warrantyEnd: "2020-01-01" }));
    await saveAsset(s.agent, null, pc({ name: "Imprimante RDC", type: "printer", tag: "INV-002", status: "in_stock" }));
    await expect(saveAsset(s.agent, null, pc({ tag: "INV-001" }))).rejects.toThrow(AssetError);
    expect((await listAssets(s.agent, { q: "sn-aaa" })).map((a) => a.id)).toEqual([id]);
    expect((await listAssets(s.agent, { type: "printer" })).map((a) => a.name)).toEqual(["Imprimante RDC"]);
    expect((await listAssets(s.agent, { warranty: true })).map((a) => a.id)).toEqual([id]);
    // Le même numéro d'inventaire reste libre dans une autre structure.
    await expect(saveAsset(other.agent, null, pc({ tag: "INV-001" }))).resolves.toBeTruthy();
  });

  it("réserve la gestion aux agents et valide la saisie", async () => {
    await expect(listAssets(s.requester)).rejects.toThrow(AssetError);
    await expect(saveAsset(s.requester, null, pc())).rejects.toThrow(AssetError);
    await expect(saveAsset(s.agent, null, pc({ name: "x" }))).rejects.toThrow(AssetError);
    await expect(saveAsset(s.agent, null, pc({ purchaseDate: "31/12/2024" }))).rejects.toThrow(AssetError);
    // On ne peut pas attribuer un actif à quelqu'un d'une autre structure.
    await expect(saveAsset(s.agent, null, pc({ assignedToId: other.requester.userId }))).rejects.toThrow(AssetError);
  });

  it("isole les actifs entre structures", async () => {
    const { id } = await saveAsset(s.agent, null, pc({ name: "Serveur fichiers", type: "server" }));
    await expect(getAsset(other.agent, id)).rejects.toThrow(AssetError);
    await expect(saveAsset(other.agent, id, pc())).rejects.toThrow(AssetError);
    await expect(deleteAsset(other.admin, id)).rejects.toThrow(AssetError);
  });

  it("seul un admin supprime un actif", async () => {
    const { id } = await saveAsset(s.agent, null, pc({ name: "Vieux PC" }));
    await expect(deleteAsset(s.agent, id)).rejects.toThrow(AssetError);
    await deleteAsset(s.admin, id);
    await expect(getAsset(s.agent, id)).rejects.toThrow(AssetError);
  });
});

describe("parc : relations et tickets", () => {
  it("calcule les actifs impactés par une panne", async () => {
    const sw = await saveAsset(s.agent, null, pc({ name: "Switch étage 1", type: "network" }));
    const printer = await saveAsset(s.agent, null, pc({ name: "Imprimante étage 1", type: "printer" }));
    const scan = await saveAsset(s.agent, null, pc({ name: "Poste scan", type: "computer" }));
    await addRelation(s.agent, printer.id, sw.id, "connected_to");
    await addRelation(s.agent, scan.id, printer.id, "depends_on");
    await expect(addRelation(s.agent, sw.id, sw.id, "depends_on")).rejects.toThrow(AssetError);

    const detail = await getAsset(s.agent, sw.id);
    expect(detail.incoming.map((r) => r.name)).toEqual(["Imprimante étage 1"]);

    const t = await createTicket(s.agent, { type: "incident", title: "Switch hors service", requesterId: s.requester.userId });
    await linkAsset(s.agent, t.id, sw.id);
    await linkAsset(s.agent, t.id, sw.id); // sans doublon
    const { linked, impacted } = await ticketAssetsFor(s.agent, t.id);
    expect(linked.map((a) => a.name)).toEqual(["Switch étage 1"]);
    expect(impacted.map((a) => [a.name, a.depth])).toEqual([
      ["Imprimante étage 1", 1],
      ["Poste scan", 2],
    ]);
    expect((await getAsset(s.agent, sw.id)).tickets.map((x) => x.id)).toEqual([t.id]);

    await unlinkAsset(s.agent, t.id, sw.id);
    const events = await withTenant(s.tenantId, (tx) => tx.select().from(ticketEvents).where(eq(ticketEvents.ticketId, t.id)));
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(["asset_linked", "asset_unlinked"]));
    expect(events.filter((e) => e.type === "asset_linked")).toHaveLength(1);
  });

  it("un demandeur ne rattache que ses propres équipements à ses propres tickets", async () => {
    const mine = await saveAsset(s.agent, null, pc({ name: "Portable Sow", type: "laptop", assignedToId: s.requester.userId }));
    const notMine = await saveAsset(s.agent, null, pc({ name: "Portable Bah", type: "laptop", assignedToId: s.otherRequester.userId }));
    expect((await myAssets(s.requester)).map((a) => a.name)).toEqual(["Portable Sow"]);

    const t = await createTicket(s.requester, { type: "incident", title: "Écran noir au démarrage" });
    await expect(linkAsset(s.requester, t.id, notMine.id)).rejects.toThrow(AssetError);
    await linkAsset(s.requester, t.id, mine.id);
    const view = await ticketAssetsFor(s.requester, t.id);
    expect(view.linked.map((a) => a.name)).toEqual(["Portable Sow"]);
    expect(view.impacted).toEqual([]);
    await expect(ticketAssetsFor(s.otherRequester, t.id)).rejects.toThrow(AssetError);
    await expect(linkAsset(s.otherRequester, t.id, notMine.id)).rejects.toThrow(AssetError);
    await expect(unlinkAsset(s.requester, t.id, mine.id)).rejects.toThrow(AssetError);
  });
});

describe("import GLPI", () => {
  it("lit les CSV GLPI (guillemets, séparateur, encodage)", () => {
    expect(parseCsv('"Nom";"Lieu"\r\n"PC ""A""";"Siège > 2e"\n"B";"x\ny"\n')).toEqual([
      ["Nom", "Lieu"],
      ['PC "A"', "Siège > 2e"],
      ["B", "x\ny"],
    ]);
    expect(parseCsv("Name,Serial number\nPC1,123")).toEqual([
      ["Name", "Serial number"],
      ["PC1", "123"],
    ]);
    expect(decodeCsv(new Uint8Array([0xef, 0xbb, 0xbf, 0x4d, 0xc3, 0xa9]))).toBe("Mé");
    expect(decodeCsv(new Uint8Array([0x4d, 0xe9]))).toBe("Mé"); // Windows-1252
    expect(parseGlpiDate("2025-03-04 10:00")).toBe("2025-03-04");
    expect(parseGlpiDate("04-03-2025")).toBe("2025-03-04");
    expect(parseGlpiDate("")).toBeNull();
    expect(mapStatus("En stock")).toBe("in_stock");
    expect(mapStatus("Hors service")).toBe("retired");
    expect(mapStatus("En réparation")).toBe("maintenance");
    expect(mapStatus("Production")).toBe("in_use");
    expect(mapType("computer", "Portable")).toBe("laptop");
    expect(mapType("printer", "Laser")).toBe("printer");
  });

  const csv = [
    '"ID";"Nom";"Entité";"Statut";"Fabricant";"Numéro de série";"Type";"Modèle";"Lieu";"Numéro d\'inventaire";"Utilisateur";"Date d\'achat"',
    '"12";"PC-COMPTA-01";"Racine";"En service";"Dell";"7XK2J3";"Desktop";"OptiPlex 7010";"Siège > RDC";"BX-0012";"SOW Demandeur";"15-06-2022"',
    '"13";"LAPTOP-DG";"Racine";"En service";"Lenovo";"PF3ABC";"Portable";"ThinkPad T14";"Siège > 1er";"BX-0013";"inconnu.user";""',
    '"14";"";"Racine";"";"";"";"";"";"";"";"";""',
    '"15";"PC-STOCK";"Racine";"En stock";"HP";"CZC999";"Desktop";"ProDesk";"Magasin";"BX-0012";"";""',
    '"12";"PC-COMPTA-01";"Racine";"En service";"Dell";"7XK2J3";"Desktop";"OptiPlex 7010";"Siège > RDC";"BX-0012";"";""',
  ].join("\n");

  it("simule, importe puis réimporte sans doublon", async () => {
    const t = await makeTenant("Import");
    try {
      const dry = await importGlpiCsv(t.agent, csv, { kind: "computer", dryRun: true });
      expect(dry).toMatchObject({ created: 3, updated: 0, dryRun: true });
      expect(dry.errors).toEqual([
        { line: 4, reason: "missing_name" },
        { line: 6, reason: "duplicate_in_file" },
      ]);
      expect(dry.unmatchedUsers).toEqual(["inconnu.user"]);
      expect(await withTenant(t.tenantId, (tx) => tx.select().from(assets))).toHaveLength(0);

      const real = await importGlpiCsv(t.agent, csv, { kind: "computer", dryRun: false });
      expect(real).toMatchObject({ created: 3, updated: 0 });
      const rows = await withTenant(t.tenantId, (tx) => tx.select().from(assets));
      const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
      expect(byName["PC-COMPTA-01"]).toMatchObject({
        tag: "BX-0012",
        type: "computer",
        status: "in_use",
        manufacturer: "Dell",
        location: "Siège > RDC",
        assignedToId: t.requester.userId, // « SOW Demandeur » = « Demandeur Sow »
        purchaseDate: "2022-06-15",
        externalId: "glpi:computer:12",
      });
      expect(byName["LAPTOP-DG"]).toMatchObject({ type: "laptop", assignedToId: null });
      // Inventaire déjà utilisé par un autre objet GLPI : l'actif est créé sans numéro, jamais fusionné.
      expect(byName["PC-STOCK"]).toMatchObject({ tag: null, status: "in_stock", externalId: "glpi:computer:15" });

      const again = await importGlpiCsv(t.agent, csv.replace("OptiPlex 7010", "OptiPlex 7020"), { kind: "computer", dryRun: false });
      expect(again).toMatchObject({ created: 0, updated: 3 });
      expect(await withTenant(t.tenantId, (tx) => tx.select().from(assets))).toHaveLength(3);
      expect((await listAssets(t.agent, { q: "7XK2J3" }))[0].model).toBe("OptiPlex 7020");
    } finally {
      await dropTenant(t.tenantId);
    }
  });

  it("rapproche un actif saisi à la main par son numéro de série", async () => {
    const t = await makeTenant("Import manuel");
    try {
      await saveAsset(t.agent, null, pc({ name: "Ancien nom", serialNumber: "7xk2j3", notes: "Écran fissuré" }));
      const r = await importGlpiCsv(t.agent, csv, { kind: "computer", dryRun: false });
      expect(r).toMatchObject({ created: 2, updated: 1 });
      const [a] = await listAssets(t.agent, { q: "PC-COMPTA" });
      expect(a).toMatchObject({ externalId: "glpi:computer:12", notes: "Écran fissuré" });
    } finally {
      await dropTenant(t.tenantId);
    }
  });

  it("refuse un fichier sans colonne Nom ou un demandeur", async () => {
    await expect(importGlpiCsv(s.agent, "Lieu;Statut\nA;B", { kind: "computer", dryRun: true })).rejects.toThrow(AssetError);
    await expect(importGlpiCsv(s.requester, csv, { kind: "computer", dryRun: true })).rejects.toThrow(AssetError);
  });
});
