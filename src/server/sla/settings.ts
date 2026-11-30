import { z } from "zod";
import { withTenant } from "@/db/client";
import { slaPolicies, slaSettings, type Priority } from "@/db/schema";
import type { Actor } from "../tickets/service";
import { loadSlaConfig } from "./service";

/** Lecture et enregistrement des réglages SLA d'une structure (administrateur uniquement). */

export class SlaSettingsError extends Error {
  constructor(public code: "forbidden" | "invalid") {
    super(code);
  }
}

export async function getSlaSettings(actor: Actor) {
  return withTenant(actor.tenantId, (tx) => loadSlaConfig(tx, actor.tenantId));
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const slaSettingsSchema = z
  .object({
    workdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
    startMinute: z.number().int().min(0).max(24 * 60),
    endMinute: z.number().int().min(0).max(24 * 60),
    maliHolidays: z.boolean(),
    extraHolidays: z.array(z.string().regex(DATE_RE)).max(100),
    policies: z
      .array(
        z.object({
          priority: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
          responseMinutes: z.number().int().min(5).max(60 * 24 * 60),
          resolutionMinutes: z.number().int().min(5).max(60 * 24 * 60),
          businessHours: z.boolean(),
        }),
      )
      .length(4),
  })
  .refine((v) => v.endMinute > v.startMinute, { path: ["endMinute"] })
  .refine((v) => v.policies.every((p) => p.resolutionMinutes >= p.responseMinutes), { path: ["policies"] });

export type SlaSettingsInput = z.infer<typeof slaSettingsSchema>;

/** Les nouvelles règles s'appliquent aux tickets créés ou modifiés ensuite. */
export async function saveSlaSettings(actor: Actor, raw: unknown) {
  if (actor.role !== "admin") throw new SlaSettingsError("forbidden");
  const parsed = slaSettingsSchema.safeParse(raw);
  if (!parsed.success) throw new SlaSettingsError("invalid");
  const v = parsed.data;
  await withTenant(actor.tenantId, async (tx) => {
    const row = {
      tenantId: actor.tenantId,
      workdays: [...new Set(v.workdays)].sort(),
      startMinute: v.startMinute,
      endMinute: v.endMinute,
      maliHolidays: v.maliHolidays,
      extraHolidays: [...new Set(v.extraHolidays)].sort(),
    };
    await tx.insert(slaSettings).values(row).onConflictDoUpdate({ target: slaSettings.tenantId, set: row });
    for (const p of v.policies) {
      const values = { tenantId: actor.tenantId, ...p, priority: p.priority as Priority };
      await tx
        .insert(slaPolicies)
        .values(values)
        .onConflictDoUpdate({ target: [slaPolicies.tenantId, slaPolicies.priority], set: values });
    }
  });
}
