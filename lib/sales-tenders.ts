// Which "non-revenue" payment lines of a closing report are sales (customer feedback 2026-11-25 and 2026-11-29, YUNA:
// "Yuna Breakfast Homa", "Breakfast Coupon" and "FB Credit Homa" must count, "Welfare" and "Marketing" must not).
// A POS that splits revenue from non-revenue lists both kinds under one heading, so the line's NAME decides:
//   1. the company's own words (settings / remembered from the review screen): "never count" first, then "count";
//   2. given away (staff welfare, marketing, complimentary …) → not sales;
//   3. billed to someone (coupon, voucher, credit, room / hotel charge …) → sales;
//   4. anything else → not counted (the POS itself calls it non-revenue) but shown as unsure, for a person to decide —
//      the choice made on the review screen is remembered for the next report.
// Pure. The words live in company_settings.extras: salesCount / salesSkip (lists of names or parts of names).

export type TenderRules = { count: string[]; skip: string[] };
export const NO_RULES: TenderRules = { count: [], skip: [] };

/** One non-revenue payment line: counted in the sales or left out, and whether a rule decided it (sure) */
export type Tender = { name: string; amount: number; counted: boolean; sure: boolean };

/** Food given away, not sold */
export const GIVEN_AWAY = /welfare|สวัสดิการ|staff|พนักงาน|marketing|การตลาด|promot|complimentary|\bcomp\b|entertain|รับรอง|\bfoc\b|ฟรี|\bfree\b|tasting|ชิม|waste|ทิ้ง|ของเสีย|owner|เจ้าของ|\btest\b|ทดสอบ/i;
/** Sold, to be paid by someone else or paid before */
export const BILLED = /coupon|คูปอง|voucher|วอเชอร์|credit|เครดิต|city\s*ledger|\broom\b|ห้องพัก|hotel|โรงแรม|invoice|วางบิล|ลูกหนี้|gift\s*card|บัตรของขวัญ/i;

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const words = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.map((x) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim() : "")).filter((x) => x.length >= 2 && x.length <= 60))].slice(0, 60) : []);

/** The company's words from company_settings.extras (anything else there is ignored) */
export function readTenderRules(extras: unknown): TenderRules {
  const o = extras && typeof extras === "object" && !Array.isArray(extras) ? (extras as Record<string, unknown>) : {};
  return { count: words(o.salesCount), skip: words(o.salesSkip) };
}

const has = (list: readonly string[], name: string) => list.some((w) => norm(name).includes(norm(w)));

/** Is this non-revenue line a sale? `sure` is false when no rule knows the name */
export function classifyTender(name: string, rules: TenderRules = NO_RULES): { counted: boolean; sure: boolean } {
  if (has(rules.skip, name)) return { counted: false, sure: true };
  if (has(rules.count, name)) return { counted: true, sure: true };
  if (GIVEN_AWAY.test(name)) return { counted: false, sure: true };
  if (BILLED.test(name)) return { counted: true, sure: true };
  return { counted: false, sure: false };
}

/**
 * The rules after a person said on the review screen that a line counts (or does not): the line's name goes into that
 * list and leaves the other. Nothing changes when the rules already say so.
 */
export function rememberTender(rules: TenderRules, name: string, counted: boolean): TenderRules {
  const clean = name.replace(/\s+/g, " ").trim();
  if (clean.length < 2) return rules;
  const now = classifyTender(clean, rules);
  if (now.sure && now.counted === counted) return rules;
  const without = (list: string[]) => list.filter((w) => !norm(clean).includes(norm(w)) && norm(w) !== norm(clean));
  return counted ? { count: [...without(rules.count), clean], skip: without(rules.skip) } : { count: without(rules.count), skip: [...without(rules.skip), clean] };
}

/** Sales of a split report: the printed revenue total plus the counted lines (baht, to the satang) */
export const tenderGross = (revenue: number, tenders: readonly Pick<Tender, "amount" | "counted">[]): number =>
  Math.round(tenders.reduce((a, t) => (t.counted ? a + Math.round(t.amount * 100) : a), Math.round(revenue * 100))) / 100;
