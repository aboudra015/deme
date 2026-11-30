"use server";

import { APIError } from "better-auth/api";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { LOCALE_COOKIE } from "@/i18n/server";
import { isLocale } from "@/i18n/messages";
import { getAuth } from "@/lib/auth";
import { createTenantWithAdmin } from "@/server/tenants";

export type FormState =
  | {
      error?: "invalid" | "email_taken" | "credentials" | "closed" | "unknown";
      /** Valeurs saisies (hors mot de passe), réaffichées après une erreur. */
      values?: Record<string, string>;
    }
  | undefined;

function keepValues(formData: FormData, names: string[]): Record<string, string> {
  return Object.fromEntries(names.map((n) => [n, String(formData.get(n) ?? "")]));
}

export async function signupAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const res = await createTenantWithAdmin({
    organization: formData.get("organization"),
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!res.ok) return { error: res.error, values: keepValues(formData, ["organization", "name", "email"]) };
  redirect("/app");
}

const loginSchema = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(1),
});

export async function loginAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  const values = keepValues(formData, ["email"]);
  if (!parsed.success) return { error: "invalid", values };

  try {
    await getAuth().api.signInEmail({ body: parsed.data, headers: await headers() });
  } catch (err) {
    if (err instanceof APIError) return { error: "credentials", values };
    console.error("Échec de la connexion", err);
    return { error: "unknown", values };
  }
  redirect("/app");
}

export async function logoutAction() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/");
}

export async function setLocaleAction(formData: FormData) {
  const locale = formData.get("locale");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });
}
