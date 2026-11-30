import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { GET as health } from "@/app/api/health/route";
import { closeDb } from "@/db/client";
import { BillingError, choosePlan, switchToFree } from "@/server/billing/service";
import { appVersion, isSovereign, signupOpen } from "@/server/edition";
import { createTenantWithAdmin } from "@/server/tenants";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;

beforeAll(async () => {
  s = await makeTenant("Édition");
});
afterEach(() => {
  delete process.env.DEME_EDITION;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await closeDb();
});

describe("édition Souverain", () => {
  it("se choisit par DEME_EDITION, SaaS par défaut", () => {
    expect(isSovereign()).toBe(false);
    process.env.DEME_EDITION = "souverain";
    expect(isSovereign()).toBe(true);
    expect(appVersion()).toBeTruthy();
  });

  it("une fois une structure créée, l'inscription est fermée", async () => {
    expect(await signupOpen()).toBe(true); // SaaS : toujours ouverte
    process.env.DEME_EDITION = "souverain";
    expect(await signupOpen()).toBe(false); // la base de test contient déjà des structures
    const res = await createTenantWithAdmin({
      organization: "Deuxième structure",
      name: "Intrus",
      email: `intrus-${crypto.randomUUID()}@exemple.ml`,
      password: "motdepasse-solide",
    });
    expect(res).toEqual({ ok: false, error: "closed" });
  });

  it("l'offre ne se change pas (ni abonnement ni passage en Gratuit)", async () => {
    process.env.DEME_EDITION = "souverain";
    await expect(choosePlan(s.admin, "pro")).rejects.toThrow(BillingError);
    await expect(switchToFree(s.admin)).rejects.toThrow(BillingError);
  });
});

describe("santé du service", () => {
  it("répond 200 avec la version quand la base répond, sans donnée de client", async () => {
    const res = await health();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ status: "ok", edition: "saas" });
    expect(Object.keys(body).sort()).toEqual(["db_ms", "edition", "status", "version"]);
  });
});
