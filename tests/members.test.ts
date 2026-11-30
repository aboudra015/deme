import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "@/db/client";
import { account, user } from "@/db/schema";
import { sentMails } from "@/server/mail/mailer";
import {
  acceptInvitation,
  changeRole,
  findInvitation,
  inviteMember,
  listMembersWithStatus,
  revokeInvitation,
} from "@/server/members";
import { dropTenant, makeTenant } from "./helpers";

type T = Awaited<ReturnType<typeof makeTenant>>;
let s: T;
let other: T;
const email = () => `invite-${crypto.randomUUID()}@exemple.ml`;
const tokenOf = (url: string) => url.split("/invite/")[1];

beforeAll(async () => {
  s = await makeTenant("Membres");
  other = await makeTenant("Autre");
});
beforeEach(() => {
  sentMails.length = 0;
});
afterAll(async () => {
  await dropTenant(s.tenantId);
  await dropTenant(other.tenantId);
  await closeDb();
});

describe("invitations", () => {
  it("l'admin invite : un email part avec le lien, l'invité active son compte avec le bon rôle", async () => {
    const mail = email();
    const { url } = await inviteMember(s.admin, { name: "Kadiatou", email: mail, role: "agent" });
    expect(sentMails).toHaveLength(1);
    expect(sentMails[0].to).toBe(mail);
    expect(sentMails[0].text).toContain(url);

    const found = await findInvitation(tokenOf(url));
    expect(found?.tenantName).toBe("Membres");

    await acceptInvitation(tokenOf(url), { name: "Kadiatou Sidibé", password: "motdepasse-solide" });
    const [u] = await getDb().select().from(user).where(eq(user.email, mail));
    expect(u).toMatchObject({ tenantId: s.tenantId, role: "agent", name: "Kadiatou Sidibé" });

    // Le lien ne sert qu'une fois.
    expect(await findInvitation(tokenOf(url))).toBeNull();
    await expect(acceptInvitation(tokenOf(url), { name: "X", password: "motdepasse-solide" })).rejects.toMatchObject({
      code: "expired",
    });
  });

  it("un contact connu par email garde son historique en activant son compte", async () => {
    const mail = email();
    const contactId = crypto.randomUUID();
    await getDb().insert(user).values({ id: contactId, name: "Contact", email: mail, tenantId: s.tenantId, role: "requester" });

    const { url } = await inviteMember(s.admin, { name: "Contact", email: mail, role: "requester" });
    await acceptInvitation(tokenOf(url), { name: "Contact Traoré", password: "motdepasse-solide" });

    const [cred] = await getDb()
      .select()
      .from(account)
      .where(and(eq(account.userId, contactId), eq(account.providerId, "credential")));
    expect(cred).toBeDefined();
    const { members } = await listMembersWithStatus(s.admin);
    expect(members.find((m) => m.id === contactId)).toMatchObject({ hasAccount: true, name: "Contact Traoré" });
  });

  it("refuse l'email d'un membre d'une autre structure", async () => {
    const [theirs] = await getDb().select().from(user).where(eq(user.id, other.agent.userId));
    await expect(
      inviteMember(s.admin, { name: "Intrus", email: theirs.email, role: "agent" }),
    ).rejects.toMatchObject({ code: "email_taken" });
  });

  it("seul un admin invite, change un rôle ou voit la liste", async () => {
    await expect(inviteMember(s.agent, { name: "X Y", email: email(), role: "agent" })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(listMembersWithStatus(s.agent)).rejects.toMatchObject({ code: "forbidden" });
    await expect(changeRole(s.agent, s.requester.userId, "admin")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("refuse un jeton inconnu et des champs invalides", async () => {
    expect(await findInvitation("inconnu")).toBeNull();
    await expect(inviteMember(s.admin, { name: "A", email: "pas-un-email", role: "agent" })).rejects.toMatchObject({
      code: "invalid",
    });
  });

  it("liste et révoque les invitations en attente de la structure uniquement", async () => {
    await inviteMember(s.admin, { name: "En attente", email: email(), role: "requester" });
    const { pending } = await listMembersWithStatus(s.admin);
    const inv = pending.find((p) => p.name === "En attente")!;
    expect(inv).toBeDefined();
    await revokeInvitation(other.admin, inv.id);
    expect((await listMembersWithStatus(s.admin)).pending.some((p) => p.id === inv.id)).toBe(true);
    await revokeInvitation(s.admin, inv.id);
    expect((await listMembersWithStatus(s.admin)).pending.some((p) => p.id === inv.id)).toBe(false);
  });
});

describe("rôles", () => {
  it("l'admin change le rôle d'un membre de sa structure, pas le sien ni celui d'une autre structure", async () => {
    await changeRole(s.admin, s.otherRequester.userId, "agent");
    const [u] = await getDb().select().from(user).where(eq(user.id, s.otherRequester.userId));
    expect(u.role).toBe("agent");
    await changeRole(s.admin, s.otherRequester.userId, "requester");

    await expect(changeRole(s.admin, s.admin.userId, "agent")).rejects.toMatchObject({ code: "self" });
    await expect(changeRole(s.admin, other.agent.userId, "admin")).rejects.toMatchObject({ code: "not_found" });
  });
});
