import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { account, invitations, ROLES, tenants, user, type Role } from "@/db/schema";
import { getAuth } from "@/lib/auth";
import { appUrl, sendMail } from "./mail/mailer";
import { render } from "./mail/templates";
import { canAddStaff } from "./billing/service";
import type { Actor } from "./tickets/service";

/**
 * Membres d'une structure : liste, invitations, rôles.
 * Les tables `user` et `invitations` sont globales : chaque requête filtre explicitement par tenant.
 */

export const INVITATION_DAYS = 7;

export type MemberErrorCode = "forbidden" | "invalid" | "email_taken" | "not_found" | "expired" | "self" | "agent_limit";

export class MemberError extends Error {
  constructor(public code: MemberErrorCode) {
    super(code);
    this.name = "MemberError";
  }
}

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function assertAdmin(actor: Actor) {
  if (actor.role !== "admin") throw new MemberError("forbidden");
}

export async function listMembersWithStatus(actor: Actor) {
  assertAdmin(actor);
  const db = getDb();
  const [members, pending] = await Promise.all([
    db
      .select({
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        createdAt: user.createdAt,
        accountId: account.id,
      })
      .from(user)
      .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
      .where(eq(user.tenantId, actor.tenantId))
      .orderBy(asc(user.name)),
    db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.tenantId, actor.tenantId),
          isNull(invitations.acceptedAt),
          gt(invitations.expiresAt, new Date()),
        ),
      )
      .orderBy(asc(invitations.createdAt)),
  ]);
  return {
    // « contact » : personne connue par email (ticket reçu par email) sans compte activé.
    members: members.map(({ accountId, ...m }) => ({ ...m, hasAccount: Boolean(accountId) })),
    pending,
  };
}

const inviteSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().trim().toLowerCase(),
  role: z.enum(ROLES),
});

/** Invite une personne : un lien d'activation valable 7 jours lui est envoyé par email. */
export async function inviteMember(actor: Actor, raw: unknown) {
  assertAdmin(actor);
  const parsed = inviteSchema.safeParse(raw);
  if (!parsed.success) throw new MemberError("invalid");
  const input = parsed.data;
  const db = getDb();
  if (input.role !== "requester" && !(await canAddStaff(actor.tenantId))) throw new MemberError("agent_limit");

  // Un email appartient à une seule structure. Un « contact » de la même structure peut être invité.
  const [existing] = await db
    .select({ id: user.id, tenantId: user.tenantId, accountId: account.id })
    .from(user)
    .leftJoin(account, and(eq(account.userId, user.id), eq(account.providerId, "credential")))
    .where(eq(user.email, input.email));
  if (existing && (existing.tenantId !== actor.tenantId || existing.accountId)) {
    throw new MemberError("email_taken");
  }

  const token = randomBytes(32).toString("base64url");
  await db.insert(invitations).values({
    tenantId: actor.tenantId,
    email: input.email,
    name: input.name,
    role: input.role,
    tokenHash: hashToken(token),
    invitedBy: actor.userId,
    expiresAt: new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000),
  });

  const [[tenant], [inviter]] = await Promise.all([
    db.select().from(tenants).where(eq(tenants.id, actor.tenantId)),
    db.select({ name: user.name }).from(user).where(eq(user.id, actor.userId)),
  ]);
  const url = appUrl(`/invite/${token}`);
  const { subject, text } = render(tenant.locale, "invitation", {
    name: input.name,
    tenant: tenant.name,
    inviter: inviter?.name ?? tenant.name,
    url,
  });
  const sent = await sendMail({ to: input.email, subject, text });
  return { url, sent };
}

/** Invitation valide (non utilisée, non expirée) correspondant au jeton, avec le nom de la structure. */
export async function findInvitation(token: string) {
  if (!token || token.length > 100) return null;
  const [row] = await getDb()
    .select({ invitation: invitations, tenantName: tenants.name })
    .from(invitations)
    .innerJoin(tenants, eq(tenants.id, invitations.tenantId))
    .where(eq(invitations.tokenHash, hashToken(token)));
  if (!row || row.invitation.acceptedAt || row.invitation.expiresAt < new Date()) return null;
  return row;
}

/** Active le compte invité. Si la personne était déjà un « contact », son historique est conservé. */
export async function acceptInvitation(token: string, raw: { name: unknown; password: unknown }) {
  const found = await findInvitation(token);
  if (!found) throw new MemberError("expired");
  const inv = found.invitation;
  const parsed = z
    .object({ name: z.string().trim().min(2).max(120), password: z.string().min(8).max(128) })
    .safeParse(raw);
  if (!parsed.success) throw new MemberError("invalid");
  const { name, password } = parsed.data;
  const db = getDb();
  const auth = getAuth();

  const [existing] = await db.select().from(user).where(eq(user.email, inv.email));
  if (existing) {
    const [cred] = await db
      .select({ id: account.id })
      .from(account)
      .where(and(eq(account.userId, existing.id), eq(account.providerId, "credential")));
    if (existing.tenantId !== inv.tenantId || cred) throw new MemberError("email_taken");
    const ctx = await auth.$context;
    await ctx.internalAdapter.linkAccount({
      userId: existing.id,
      providerId: "credential",
      accountId: existing.id,
      password: await ctx.password.hash(password),
    });
    await db.update(user).set({ name, role: inv.role }).where(eq(user.id, existing.id));
  } else {
    await auth.api.signUpEmail({
      body: { name, email: inv.email, password, tenantId: inv.tenantId, role: inv.role },
    });
  }

  await db.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, inv.id));
  return { email: inv.email };
}

export async function changeRole(actor: Actor, userId: string, role: Role) {
  assertAdmin(actor);
  if (!(ROLES as readonly string[]).includes(role)) throw new MemberError("invalid");
  if (userId === actor.userId) throw new MemberError("self");
  if (role !== "requester") {
    const [current] = await getDb().select({ role: user.role }).from(user).where(and(eq(user.id, userId), eq(user.tenantId, actor.tenantId)));
    if (current?.role === "requester" && !(await canAddStaff(actor.tenantId))) throw new MemberError("agent_limit");
  }
  const updated = await getDb()
    .update(user)
    .set({ role })
    .where(and(eq(user.id, userId), eq(user.tenantId, actor.tenantId)))
    .returning({ id: user.id });
  if (updated.length === 0) throw new MemberError("not_found");
}

export async function revokeInvitation(actor: Actor, invitationId: string) {
  assertAdmin(actor);
  await getDb()
    .delete(invitations)
    .where(
      and(eq(invitations.id, invitationId), eq(invitations.tenantId, actor.tenantId), isNull(invitations.acceptedAt)),
    );
}
