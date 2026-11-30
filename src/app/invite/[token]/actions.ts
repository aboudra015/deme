"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/lib/auth";
import { acceptInvitation, MemberError, type MemberErrorCode } from "@/server/members";

export type AcceptState = { error?: MemberErrorCode | "unknown" } | undefined;

export async function acceptInviteAction(_prev: AcceptState, fd: FormData): Promise<AcceptState> {
  const password = fd.get("password");
  try {
    const { email } = await acceptInvitation(String(fd.get("token") ?? ""), { name: fd.get("name"), password });
    await getAuth().api.signInEmail({ body: { email, password: String(password) }, headers: await headers() });
  } catch (err) {
    if (err instanceof MemberError) return { error: err.code };
    console.error(err);
    return { error: "unknown" };
  }
  redirect("/app");
}
