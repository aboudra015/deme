"use server";

import { revalidatePath } from "next/cache";
import { ROLES, type Role } from "@/db/schema";
import { requireUser } from "@/lib/session";
import { changeRole, inviteMember, MemberError, revokeInvitation, type MemberErrorCode } from "@/server/members";

export type InviteState = { error?: MemberErrorCode | "unknown"; url?: string; sent?: boolean } | undefined;
export type SimpleState = { error?: MemberErrorCode | "unknown" } | undefined;

async function actor() {
  const me = await requireUser();
  return { userId: me.id, tenantId: me.tenant.id, role: me.role };
}

function fail(err: unknown) {
  if (err instanceof MemberError) return { error: err.code };
  console.error(err);
  return { error: "unknown" as const };
}

export async function inviteAction(_prev: InviteState, fd: FormData): Promise<InviteState> {
  try {
    const res = await inviteMember(await actor(), {
      name: fd.get("name"),
      email: fd.get("email"),
      role: fd.get("role"),
    });
    revalidatePath("/app/settings");
    return { url: res.url, sent: res.sent };
  } catch (err) {
    return fail(err);
  }
}

export async function changeRoleAction(_prev: SimpleState, fd: FormData): Promise<SimpleState> {
  const role = String(fd.get("role"));
  try {
    if (!(ROLES as readonly string[]).includes(role)) return { error: "invalid" };
    await changeRole(await actor(), String(fd.get("userId")), role as Role);
    revalidatePath("/app/settings");
    return {};
  } catch (err) {
    return fail(err);
  }
}

export async function revokeAction(fd: FormData) {
  const id = String(fd.get("invitationId"));
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  await revokeInvitation(await actor(), id);
  revalidatePath("/app/settings");
}
