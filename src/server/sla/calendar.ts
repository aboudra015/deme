/**
 * Calendrier ouvré d'une structure et calcul de délais en minutes ouvrées.
 * Fonctions pures (sans base de données), testées dans tests/sla-calendar.test.ts.
 */

export type BusinessCalendar = {
  timeZone: string;
  /** Jours travaillés, norme ISO : 1 = lundi … 7 = dimanche. */
  workdays: number[];
  /** Début et fin de journée, en minutes depuis minuit (heure locale). */
  startMinute: number;
  endMinute: number;
  /** Jours fériés ajoutés par la structure (fêtes religieuses, ponts…), au format AAAA-MM-JJ. */
  extraHolidays: string[];
  /** Inclure automatiquement les jours fériés fixes du Mali. */
  maliHolidays: boolean;
};

export const DEFAULT_CALENDAR: BusinessCalendar = {
  timeZone: "Africa/Bamako",
  workdays: [1, 2, 3, 4, 5],
  startMinute: 8 * 60,
  endMinute: 17 * 60,
  extraHolidays: [],
  maliHolidays: true,
};

const pad = (n: number) => String(n).padStart(2, "0");
const isoDate = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

/** Dimanche de Pâques (algorithme grégorien anonyme). */
function easterSunday(year: number): { m: number; d: number } {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return { m: month, d: day };
}

/**
 * Jours fériés FIXES du Mali (code du travail, loi n° 05-040) + lundi de Pâques.
 * Les fêtes musulmanes (Korité, Tabaski, Maouloud, Baptême du Prophète, Achoura) suivent le
 * calendrier lunaire : chaque structure les ajoute dans ses réglages une fois les dates annoncées.
 */
export function maliFixedHolidays(year: number): string[] {
  const easter = easterSunday(year);
  const monday = new Date(Date.UTC(year, easter.m - 1, easter.d + 1));
  return [
    isoDate(year, 1, 1), // Jour de l'An
    isoDate(year, 1, 14), // Journée de la souveraineté retrouvée
    isoDate(year, 1, 20), // Fête de l'Armée
    isoDate(year, 3, 26), // Journée des Martyrs
    isoDate(year, monday.getUTCMonth() + 1, monday.getUTCDate()), // Lundi de Pâques
    isoDate(year, 5, 1), // Fête du Travail
    isoDate(year, 5, 25), // Journée de l'Afrique
    isoDate(year, 9, 22), // Fête de l'Indépendance
    isoDate(year, 12, 25), // Noël
  ];
}

// ─── Fuseaux horaires (sans bibliothèque) ──────────────────────────────────

type Local = { y: number; m: number; d: number; minute: number; weekday: number };

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string) {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      weekday: "short",
    });
    formatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export function toLocal(date: Date, tz: string): Local {
  const parts = Object.fromEntries(formatter(tz).formatToParts(date).map((p) => [p.type, p.value]));
  return {
    y: Number(parts.year),
    m: Number(parts.month),
    d: Number(parts.day),
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    weekday: WEEKDAYS[parts.weekday] ?? 1,
  };
}

/** Instant UTC correspondant à une heure locale (gère les changements d'heure). */
export function fromLocal(y: number, m: number, d: number, minute: number, tz: string): Date {
  const wall = Date.UTC(y, m - 1, d, 0, minute);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const l = toLocal(new Date(guess), tz);
    const shown = Date.UTC(l.y, l.m - 1, l.d, 0, l.minute);
    guess += wall - shown;
  }
  return new Date(guess);
}

function nextDay(l: { y: number; m: number; d: number }) {
  const n = new Date(Date.UTC(l.y, l.m - 1, l.d + 1));
  return { y: n.getUTCFullYear(), m: n.getUTCMonth() + 1, d: n.getUTCDate() };
}

// ─── Calendrier ────────────────────────────────────────────────────────────

export function makeHolidayChecker(cal: BusinessCalendar) {
  const cache = new Map<number, Set<string>>();
  return (y: number, m: number, d: number) => {
    let set = cache.get(y);
    if (!set) {
      set = new Set([...(cal.maliHolidays ? maliFixedHolidays(y) : []), ...cal.extraHolidays]);
      cache.set(y, set);
    }
    return set.has(isoDate(y, m, d));
  };
}

/** Fenêtres ouvrées [début, fin[ des jours couvrant l'intervalle demandé. */
function* businessWindows(from: Date, cal: BusinessCalendar, maxDays = 3660) {
  const isHoliday = makeHolidayChecker(cal);
  let day: { y: number; m: number; d: number } = toLocal(from, cal.timeZone);
  for (let i = 0; i < maxDays; i++) {
    const weekday = new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay() || 7;
    if (cal.workdays.includes(weekday) && !isHoliday(day.y, day.m, day.d) && cal.endMinute > cal.startMinute) {
      yield {
        start: fromLocal(day.y, day.m, day.d, cal.startMinute, cal.timeZone),
        end: fromLocal(day.y, day.m, day.d, cal.endMinute, cal.timeZone),
      };
    }
    day = nextDay(day);
  }
}

const MIN = 60_000;

/** Échéance : `start` + `minutes` minutes ouvrées. `null` = calendrier 24 h/24, 7 j/7. */
export function addBusinessMinutes(start: Date, minutes: number, cal: BusinessCalendar | null): Date {
  if (!cal) return new Date(start.getTime() + minutes * MIN);
  let remaining = minutes;
  for (const w of businessWindows(start, cal)) {
    const from = Math.max(start.getTime(), w.start.getTime());
    if (from >= w.end.getTime()) continue;
    const available = (w.end.getTime() - from) / MIN;
    if (remaining <= available) return new Date(from + remaining * MIN);
    remaining -= available;
  }
  throw new Error("Calendrier sans jour ouvré");
}

/** Minutes ouvrées écoulées entre deux instants. */
export function businessMinutesBetween(a: Date, b: Date, cal: BusinessCalendar | null): number {
  if (b <= a) return 0;
  if (!cal) return (b.getTime() - a.getTime()) / MIN;
  let total = 0;
  for (const w of businessWindows(a, cal)) {
    if (w.start >= b) break;
    const from = Math.max(a.getTime(), w.start.getTime());
    const to = Math.min(b.getTime(), w.end.getTime());
    if (to > from) total += (to - from) / MIN;
  }
  return total;
}
