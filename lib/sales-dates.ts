// The day a read closing report is saved on (owner 2026-11-29, after four reports of 02 / 04 / 05 / 06 November were
// saved in February, April, May and June — the day and month read the wrong way round):
//   - the company chooses the basis in settings (company_settings.extras.salesDate): "report" = the date printed on
//     the report (default; an old report goes to its old day), "today" = the day it is uploaded;
//   - with "report", a date outside the books — after today, or more than a month before the first sales day — is not
//     believed: when its day/month swap falls inside the books, the swap is used and marked; otherwise it is kept and
//     marked, for a person to check.
// Pure.

import { swappedDate } from "./sales-slips";

export type DateBasis = "report" | "today";

export const readDateBasis = (extras: unknown): DateBasis =>
  extras && typeof extras === "object" && !Array.isArray(extras) && (extras as Record<string, unknown>).salesDate === "today" ? "today" : "report";

/** What happened to the date: swapped back, kept though it looks wrong, or set to today by the company's choice */
export type DateNote = "swapped" | "odd" | "today" | null;

const shift = (d: string, by: number) => new Date(Date.parse(`${d}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);

/** How long before the first sales day a report may still be dated (filling in the month before the books began) */
export const BEFORE_FIRST = 31;

/** A real start of the books has other sales days close behind it */
const RUN_DAYS = 14;
const RUN_OTHERS = 2;

/**
 * The first sales day of the books. A stray line saved on a wrong date (2026-12-03: a 1 December report read as
 * 12 January was believed, because a stray line of February counted as the first day) is not a start: the first day
 * is the earliest day with at least two more sales days in the two weeks after it. Fewer days than that → the earliest.
 */
export function booksStart(dates: readonly string[]): string {
  const days = [...new Set(dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
  for (let i = 0; i < days.length; i++) {
    const until = shift(days[i], RUN_DAYS);
    let others = 0;
    for (let j = i + 1; j < days.length && days[j] <= until; j++) others++;
    if (others >= RUN_OTHERS) return days[i];
  }
  return days[0] ?? "";
}

/**
 * @param read the date the AI read (yyyy-mm-dd, "" when none)
 * @param today today in Bangkok
 * @param firstDay the first sales day of the books, from booksStart ("" when there are none yet)
 */
export function reportDate(read: string, today: string, firstDay: string, basis: DateBasis = "report"): { date: string; note: DateNote } {
  if (basis === "today") return { date: today, note: read && read !== today ? "today" : null };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(read)) return { date: "", note: null };
  const from = firstDay ? shift(firstDay, -BEFORE_FIRST) : "";
  const inBooks = (d: string) => d <= today && (!from || d >= from);
  if (inBooks(read)) return { date: read, note: null };
  const swap = swappedDate(read);
  return swap && inBooks(swap) ? { date: swap, note: "swapped" } : { date: read, note: "odd" };
}

/**
 * The date as the report prints it ("02/12/2026", "2-12-69", "02.12.2569") → yyyy-mm-dd, read the Thai way: day,
 * month, year (2026-12-03: the reader gave 12 February for "02/12/2026" three times out of three, so the code turns the
 * printed text itself). A Buddhist Era year is taken back 543; a two-digit year from 60 up is Buddhist (69 = 2569).
 * "" when the text is not such a date — a month name, month first (13 or more in the middle), no real day — and the
 * reader's own date is used.
 */
export function printedDate(text: unknown): string {
  if (typeof text !== "string") return "";
  // a time printed after it ("02/12/2026 - 11:03") is left aside
  const day1 = text.trim().replace(/[\s,–-]+\d{1,2}[:.]\d{2}([:.]\d{2})?(\s*[AaPp][Mm])?$/, "");
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day1);
  const m = /^(\d{1,2})\s*[/.-]\s*(\d{1,2})\s*[/.-]\s*(\d{4}|\d{2})$/.exec(day1);
  if (!iso && !m) return "";
  const day = Number(iso ? iso[3] : m![1]);
  const month = Number(iso ? iso[2] : m![2]);
  const raw = iso ? iso[1] : m![3];
  let year = Number(raw);
  if (raw.length === 2) year += year >= 60 ? 2500 : 2000;
  if (year >= 2400) year -= 543;
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1) return "";
  const out = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const d = new Date(`${out}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== out ? "" : out;
}
