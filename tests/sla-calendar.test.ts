import { describe, expect, it } from "vitest";
import {
  addBusinessMinutes,
  businessMinutesBetween,
  DEFAULT_CALENDAR,
  fromLocal,
  maliFixedHolidays,
  toLocal,
  type BusinessCalendar,
} from "@/server/sla/calendar";

const cal = DEFAULT_CALENDAR; // lun.–ven., 8 h–17 h, Bamako (UTC+0), fériés maliens
const at = (s: string) => new Date(s);

describe("jours fériés du Mali", () => {
  it("contient les fêtes fixes et le lundi de Pâques", () => {
    const h = maliFixedHolidays(2027);
    expect(h).toContain("2027-01-20");
    expect(h).toContain("2027-09-22");
    expect(h).toContain("2027-03-29"); // Pâques 2027 = 28 mars
    expect(maliFixedHolidays(2026)).toContain("2026-04-06"); // Pâques 2026 = 5 avril
  });
});

describe("minutes ouvrées", () => {
  it("ajoute dans la journée", () => {
    expect(addBusinessMinutes(at("2026-12-01T09:00:00Z"), 120, cal)).toEqual(at("2026-12-01T11:00:00Z"));
  });

  it("reporte au lendemain après 17 h et ignore la nuit", () => {
    expect(addBusinessMinutes(at("2026-12-01T16:00:00Z"), 120, cal)).toEqual(at("2026-12-02T09:00:00Z"));
    expect(addBusinessMinutes(at("2026-12-01T20:00:00Z"), 30, cal)).toEqual(at("2026-12-02T08:30:00Z"));
  });

  it("saute le week-end", () => {
    // Vendredi 4 déc. 2026, 16 h + 2 h → lundi 7 déc., 9 h
    expect(addBusinessMinutes(at("2026-12-04T16:00:00Z"), 120, cal)).toEqual(at("2026-12-07T09:00:00Z"));
  });

  it("saute les jours fériés fixes et ceux ajoutés par la structure", () => {
    // Jeudi 24 déc., 16 h + 2 h : Noël (ven. 25) puis week-end → lundi 28, 9 h
    expect(addBusinessMinutes(at("2026-12-24T16:00:00Z"), 120, cal)).toEqual(at("2026-12-28T09:00:00Z"));
    const withTabaski: BusinessCalendar = { ...cal, extraHolidays: ["2026-12-28"] };
    expect(addBusinessMinutes(at("2026-12-24T16:00:00Z"), 120, withTabaski)).toEqual(at("2026-12-29T09:00:00Z"));
  });

  it("calendrier 24 h/24 : simple addition", () => {
    expect(addBusinessMinutes(at("2026-12-05T23:00:00Z"), 120, null)).toEqual(at("2026-12-06T01:00:00Z"));
  });

  it("compte les minutes ouvrées écoulées, réciproque de l'addition", () => {
    expect(businessMinutesBetween(at("2026-12-04T16:00:00Z"), at("2026-12-07T09:00:00Z"), cal)).toBe(120);
    expect(businessMinutesBetween(at("2026-12-05T10:00:00Z"), at("2026-12-06T10:00:00Z"), cal)).toBe(0);
    const start = at("2026-12-01T10:17:00Z");
    for (const minutes of [1, 59, 540, 1000, 5000]) {
      expect(businessMinutesBetween(start, addBusinessMinutes(start, minutes, cal), cal)).toBe(minutes);
    }
  });

  it("respecte un fuseau avec changement d'heure (Paris)", () => {
    const paris: BusinessCalendar = { ...cal, timeZone: "Europe/Paris", maliHolidays: false };
    // Lundi 30 mars 2026, 9 h à Paris = 7 h UTC (heure d'été)
    expect(fromLocal(2026, 3, 30, 9 * 60, "Europe/Paris")).toEqual(at("2026-03-30T07:00:00Z"));
    // Vendredi 27 mars, 16 h Paris (15 h UTC, heure d'hiver) + 2 h → lundi 30, 9 h Paris (7 h UTC)
    expect(addBusinessMinutes(at("2026-03-27T15:00:00Z"), 120, paris)).toEqual(at("2026-03-30T07:00:00Z"));
    expect(toLocal(at("2026-03-30T07:00:00Z"), "Europe/Paris")).toMatchObject({ d: 30, minute: 540, weekday: 1 });
  });
});
