import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db/client";
import {
  createArticle,
  deleteArticle,
  getArticle,
  listArticles,
  suggestArticles,
  updateArticle,
} from "@/server/kb";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
let publicId: string;
let internalId: string;
let draftId: string;

beforeAll(async () => {
  s = await makeTenant("KB");
  other = await makeTenant("Autre KB");
  publicId = (
    await createArticle(s.agent, {
      title: "Débloquer l'imprimante réseau",
      body: "Éteignez l'imprimante, retirez le bac papier, vérifiez le toner puis rallumez.",
      status: "published",
      audience: "public",
      categoryId: s.categoryId,
    })
  ).id;
  internalId = (
    await createArticle(s.agent, {
      title: "Procédure de redémarrage du serveur de fichiers",
      body: "Se connecter en SSH, arrêter le service Samba, vérifier les disques.",
      status: "published",
      audience: "internal",
    })
  ).id;
  draftId = (
    await createArticle(s.agent, {
      title: "Configurer la messagerie sur Android",
      body: "Brouillon en cours.",
      status: "draft",
      audience: "public",
    })
  ).id;
});

afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("visibilité", () => {
  it("le demandeur ne voit que les articles publiés et publics", async () => {
    const forRequester = (await listArticles(s.requester)).map((a) => a.id);
    expect(forRequester).toEqual([publicId]);
    const forAgent = (await listArticles(s.agent)).map((a) => a.id).sort();
    expect(forAgent).toEqual([publicId, internalId, draftId].sort());
    await expect(getArticle(s.requester, internalId)).rejects.toMatchObject({ code: "not_found" });
    await expect(getArticle(s.requester, draftId)).rejects.toMatchObject({ code: "not_found" });
  });

  it("une autre structure ne voit rien", async () => {
    expect(await listArticles(other.agent)).toHaveLength(0);
    await expect(getArticle(other.agent, publicId)).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("recherche", () => {
  it("trouve par racine française (pluriel, conjugaison) et classe par pertinence", async () => {
    const res = await listArticles(s.requester, { q: "imprimantes" });
    expect(res.map((r) => r.id)).toEqual([publicId]);
    const byBody = await listArticles(s.agent, { q: "disques samba" });
    expect(byBody.map((r) => r.id)).toEqual([internalId]);
  });

  it("résiste aux caractères spéciaux", async () => {
    await expect(listArticles(s.agent, { q: "'); drop table kb_articles; --" })).resolves.toBeDefined();
    await expect(suggestArticles(s.agent, "%_\\ & | ! :*")).resolves.toEqual([]);
  });

  it("suggère des articles pendant la saisie d'un ticket", async () => {
    const res = await suggestArticles(s.requester, "Mon imprimante ne marche plus");
    expect(res.map((r) => r.id)).toEqual([publicId]);
    expect(await suggestArticles(s.requester, "serveur fichiers")).toEqual([]); // interne : agents seulement
    expect((await suggestArticles(s.agent, "serveur fichiers")).map((r) => r.id)).toEqual([internalId]);
  });
});

describe("rédaction", () => {
  it("seuls les agents rédigent ; les champs sont validés", async () => {
    await expect(
      createArticle(s.requester, { title: "Test", body: "", status: "published", audience: "public" }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(createArticle(s.agent, { title: "x", body: "", status: "published", audience: "public" })).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(
      createArticle(s.agent, { title: "Catégorie étrangère", body: "", status: "draft", audience: "public", categoryId: other.categoryId }),
    ).rejects.toMatchObject({ code: "invalid" });
  });

  it("publie un brouillon, compte les lectures et supprime", async () => {
    await updateArticle(s.agent, draftId, {
      title: "Configurer la messagerie sur Android",
      body: "Paramètres > Comptes > Ajouter.",
      status: "published",
      audience: "public",
    });
    expect((await listArticles(s.requester)).map((a) => a.id)).toContain(draftId);

    await getArticle(s.requester, draftId, { countView: true });
    await getArticle(s.requester, draftId, { countView: true });
    const { article } = await getArticle(s.agent, draftId);
    expect(article.views).toBe(2);

    await deleteArticle(s.agent, draftId);
    await expect(getArticle(s.agent, draftId)).rejects.toMatchObject({ code: "not_found" });
  });
});
