// What the AI read from a sales summary (lib/extract-sales), tidied: one entry per business day and channel. A POS
// closing report can list the delivery apps beside the shop's own sales, and an app summary can cover several days,
// so one picture may give several entries (owner, 2026-10-09). Money in satang while adding up.

import { fromSatang, toSatang } from "./money";
import { CHANNELS, type Channel, vatInsideSales } from "./sales";

export type SalesReading = {
  date: string;
  channel: Channel;
  docFrom: string;
  docTo: string;
  bills: number;
  gross: number;
  vat: number;
  exempt: number;
  confidence: "high" | "medium" | "low";
  unclear: string[];
};

/** At most this many entries from one picture (a month of one app) */
export const MAX_ENTRIES = 31;

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v * 100) / 100) : Math.max(0, Number(String(v ?? "").replace(/,/g, "")) || 0));

/**
 * Food given away, not sold (feedback 2026-11-28: YUNA's POS lists "Welfare (สวัสดิการ)" and "Marketing (การตลาด)" as
 * non-revenue payments beside the hotel's coupons and credit): never counted, whatever the AI said.
 */
export const GIVEN_AWAY = /welfare|สวัสดิการ|staff|พนักงาน|marketing|การตลาด|promot|complimentary|comp|entertain|ฟรี|free|tasting|ชิม|waste|ทิ้ง|เสีย/i;

/** The sum of the sold payment lines the AI listed for one entry (cash, card, coupons, hotel credit …), 0 when none */
function paidTotal(json: Record<string, unknown>): number {
  const lines = Array.isArray(json.payments) ? (json.payments as unknown[]) : [];
  return fromSatang(
    lines.reduce<number>((a, p) => {
      if (!p || typeof p !== "object") return a;
      const line = p as Record<string, unknown>;
      return GIVEN_AWAY.test(String(line.name ?? "")) ? a : a + toSatang(num(line.amount));
    }, 0),
  );
}

/** Printed revenue total + the billed non-revenue lines, or null when the report does not split them */
function splitTotal(json: Record<string, unknown>): number | null {
  const lines = Array.isArray(json.nonRevenue) ? (json.nonRevenue as unknown[]).filter((p): p is Record<string, unknown> => !!p && typeof p === "object") : [];
  const revenue = json.revenueTotal;
  if (!lines.length || revenue === null || revenue === undefined || revenue === "") return null;
  return fromSatang(lines.reduce<number>((a, l) => (GIVEN_AWAY.test(String(l.name ?? "")) ? a : a + toSatang(num(l.amount))), toSatang(num(revenue))));
}

function one(json: Record<string, unknown>, alone: boolean): SalesReading {
  const date = typeof json.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(json.date) ? json.date : "";
  const channel = (CHANNELS as readonly string[]).includes(String(json.channel)) ? (json.channel as Channel) : "store";
  let gross = num(json.gross);
  const exempt = num(json.exempt);
  const unclear = Array.isArray(json.unclear) ? json.unclear.map(String) : [];
  // Feedback 2026-11-25 (YUNA: "Yuna Breakfast Homa", "Breakfast Coupon", "FB Credit Homa" were not counted): sales paid
  // by coupon or on a hotel's credit are sales too. When the payment lines of a whole report add up to more than the
  // sales read, the payments win, marked to check. Only for an entry that is the whole report of its day.
  // A POS that splits revenue from non-revenue (YUNA, feedback 2026-11-28): the sales are the printed revenue total plus
  // the non-revenue lines that are billed (hotel credit, coupons), added up here — the AI's own sum of a long report was
  // off on 9 of 31 reports. Given-away lines (welfare, marketing) stay out. A different figure from the AI is marked.
  const split = alone ? splitTotal(json) : null;
  if (split !== null) {
    if (Math.abs(split - gross) > 1 && !unclear.includes("gross")) unclear.push("gross");
    gross = split;
  }
  const paid = alone && split === null ? paidTotal(json) : 0;
  const raised = split === null && paid > gross + 1;
  if (raised) {
    gross = paid;
    if (!unclear.includes("gross")) unclear.push("gross");
  }
  // No VAT printed for this line (e.g. a delivery app's part of a Z report): 7 % inside the sales, to check
  // (a VAT printed for the smaller figure does not cover the raised one: worked out again, to check). A split report's
  // printed VAT covers its revenue part only: 7 % inside the whole, from printed figures, so not marked.
  const vatGiven = split === null && !raised && json.vat !== null && json.vat !== undefined && json.vat !== "";
  const vat = vatGiven ? num(json.vat) : vatInsideSales(gross, exempt);
  if (!vatGiven && split === null && !unclear.includes("vat")) unclear.push("vat");
  if (!date && !unclear.includes("date")) unclear.push("date");
  return {
    date,
    channel,
    docFrom: String(json.docFrom ?? "").trim(),
    docTo: String(json.docTo ?? "").trim(),
    bills: Math.round(num(json.bills)),
    gross,
    vat,
    exempt,
    confidence: json.confidence === "high" || json.confidence === "low" ? json.confidence : "medium",
    unclear,
  };
}

/**
 * The reply as entries. Accepts {"entries": [...]} and, from older prompts, one flat entry. Lines of the same day and
 * channel are added up (e.g. GrabFood and GrabMart); empty lines are dropped.
 */
export function parseSalesReply(json: Record<string, unknown>): { notReport: true } | { notReport: false; readings: SalesReading[] } {
  if (json.notReport === true) return { notReport: true };
  const raw = (Array.isArray(json.entries) ? (json.entries as Record<string, unknown>[]) : [json]).slice(0, MAX_ENTRIES).filter((x) => x && typeof x === "object");
  const perDay = new Map<unknown, number>();
  for (const x of raw) perDay.set(x.date, (perDay.get(x.date) ?? 0) + 1);
  const out: SalesReading[] = [];
  for (const r of raw.map((x) => one(x, perDay.get(x.date) === 1))) {
    if (!r.gross) continue;
    const same = out.find((x) => x.date === r.date && x.channel === r.channel);
    if (!same) {
      out.push(r);
      continue;
    }
    same.gross = fromSatang(toSatang(same.gross) + toSatang(r.gross));
    same.vat = fromSatang(toSatang(same.vat) + toSatang(r.vat));
    same.exempt = fromSatang(toSatang(same.exempt) + toSatang(r.exempt));
    same.bills += r.bills;
    same.unclear = [...new Set([...same.unclear, ...r.unclear])];
  }
  return out.length ? { notReport: false, readings: out } : { notReport: true };
}
