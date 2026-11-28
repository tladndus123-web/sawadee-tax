import { describe, expect, it } from "vitest";
import { parseSalesReply } from "./sales-reading";
import type { TenderRules } from "./sales-tenders";

// The words YUNA's company keeps in its settings: lines named after the hotel are sales
const HOMA: TenderRules = { count: ["Homa"], skip: [] };
const readings = (json: Record<string, unknown>, rules = HOMA) => {
  const r = parseSalesReply(json, rules);
  if (r.notReport) throw new Error("notReport");
  return r.readings;
};

describe("parseSalesReply", () => {
  it("reads several channels of one closing report", () => {
    const r = readings({
      entries: [
        { date: "2026-10-08", channel: "store", gross: 21400, vat: 1400, bills: 52 },
        { date: "2026-10-08", channel: "grab", gross: 3210, vat: 210 },
        { date: "2026-10-08", channel: "lineman", gross: 1070, vat: null },
      ],
    });
    expect(r.map((x) => [x.channel, x.gross, x.vat])).toEqual([
      ["store", 21400, 1400],
      ["grab", 3210, 210],
      ["lineman", 1070, 70],
    ]);
    // VAT worked out, not printed: marked to check
    expect(r[2].unclear).toContain("vat");
  });

  it("adds up lines of the same day and channel", () => {
    const r = readings({ entries: [{ date: "2026-10-08", channel: "grab", gross: 1000.1, vat: 65.43 }, { date: "2026-10-08", channel: "grab", gross: 500.2, vat: 32.72, bills: 3 }] });
    expect(r).toHaveLength(1);
    expect([r[0].gross, r[0].vat, r[0].bills]).toEqual([1500.3, 98.15, 3]);
  });

  it("keeps the days of a multi-day summary apart and drops empty lines", () => {
    const r = readings({ entries: [{ date: "2026-10-01", channel: "grab", gross: 800, vat: 52.34 }, { date: "2026-10-02", channel: "grab", gross: 0 }, { date: "2026-10-03", channel: "grab", gross: "1,200", vat: 78.5 }] });
    expect(r.map((x) => `${x.date} ${x.gross}`)).toEqual(["2026-10-01 800", "2026-10-03 1200"]);
  });

  it("still reads the older single-entry reply, and flags a missing date", () => {
    const r = readings({ notReport: false, date: "", channel: "nonsense", gross: 535, vat: 35 });
    expect(r[0].channel).toBe("store");
    expect(r[0].unclear).toContain("date");
  });

  it("is not a report when nothing has sales", () => {
    expect(parseSalesReply({ notReport: true }).notReport).toBe(true);
    expect(parseSalesReply({ entries: [{ date: "2026-10-01", gross: 0 }] }).notReport).toBe(true);
  });
});

describe("sales paid by coupon or on credit (feedback 2026-11-25)", () => {
  const pay = (...a: [string, number][]) => a.map(([name, amount]) => ({ name, amount }));
  it("counts coupons and hotel credit when the sales read left them out", () => {
    const [r] = readings({ entries: [{ date: "2026-11-20", channel: "store", gross: 12000, vat: 785.05, payments: pay(["Cash", 7000], ["Credit Card", 5000], ["Breakfast Coupon", 3500], ["FB Credit Homa", 1500]) }] });
    expect(r.gross).toBe(17000);
    expect(r.unclear).toContain("gross");
    // The VAT printed for the cashier's part only is worked out again for the whole, to check
    expect(r.vat).toBe(1112.15);
    expect(r.unclear).toContain("vat");
  });
  it("keeps a report whose sales were all paid by coupon", () => {
    const [r] = readings({ entries: [{ date: "2026-11-20", channel: "store", gross: 0, vat: null, payments: pay(["Yuna Breakfast Homa", 8560]) }] });
    expect(r.gross).toBe(8560);
    expect(r.vat).toBe(560);
  });
  it("leaves the sales alone when the payments match, or when apps are split off the same report", () => {
    const [a] = readings({ entries: [{ date: "2026-11-20", channel: "store", gross: 17000, vat: 1112.15, payments: pay(["Cash", 12000], ["Breakfast Coupon", 5000]) }] });
    expect([a.gross, a.unclear]).toEqual([17000, []]);
    const r = readings({ entries: [{ date: "2026-11-20", channel: "store", gross: 9000, vat: 588.79, payments: pay(["Cash", 12000]) }, { date: "2026-11-20", channel: "grab", gross: 3000, vat: 196.26 }] });
    expect(r.map((x) => x.gross)).toEqual([9000, 3000]);
  });
});

describe("food given away is not a sale (feedback 2026-11-28)", () => {
  const pay = (...a: [string, number][]) => a.map(([name, amount]) => ({ name, amount }));
  it("leaves staff welfare and marketing out of the payment check", () => {
    // YUNA, 2026-11-07 breakfast: revenue 1,046.50 + hotel 9,240.11 + coupon 880.01 = 11,166.62; welfare 220 is not sales
    const [a] = readings({ entries: [{ date: "2026-11-07", channel: "store", gross: 11166.62, vat: 730.53, payments: pay(["Cash", 1046.5], ["Yuna Breakfast Homa", 9240.11], ["Breakfast Coupon", 880.01], ["Welfare (สวัสดิการ)", 220]) }] });
    expect([a.gross, a.unclear]).toEqual([11166.62, []]);
    const [b] = readings({ entries: [{ date: "2026-11-24", channel: "store", gross: 9149.57, vat: 598.57, payments: pay(["QR Code", 7052.37], ["Marketing (การตลาด)", 1230.5], ["FB Credit Homa", 2097.2], ["Welfare (สวัสดิการ)", 267.5]) }] });
    expect(b.gross).toBe(9149.57);
  });
  it("still adds hotel credit the sales read left out, without the welfare beside it", () => {
    const [r] = readings({ entries: [{ date: "2026-11-24", channel: "store", gross: 7052.37, vat: 461.37, payments: pay(["Cash", 7052.37], ["FB Credit Homa", 2097.2], ["Welfare (สวัสดิการ)", 267.5]) }] });
    expect(r.gross).toBe(9149.57);
  });
});

describe("a report that splits revenue from non-revenue (feedback 2026-11-28)", () => {
  const nr = (...a: [string, number][]) => a.map(([name, amount]) => ({ name, amount }));
  it("adds the printed revenue total and the hotel / coupon lines itself, without welfare or marketing", () => {
    // 2026-11-24 dinner: Total Revenue Payment 7,052.37 + FB Credit Homa 2,097.20 = 9,149.57 (Marketing 1,230.50, Welfare 267.50 out)
    const [r] = readings({ entries: [{ date: "2026-11-24", channel: "store", gross: 9382.37, vat: 461.37, revenueTotal: 7052.37, nonRevenue: nr(["Marketing (การตลาด)", 1230.5], ["FB Credit Homa", 2097.2], ["Welfare (สวัสดิการ)", 267.5]) }] });
    expect(r.gross).toBe(9149.57);
    expect(r.vat).toBe(598.57);
    // from printed figures and known names: nothing to check, whatever the AI's own sum was
    expect(r.unclear).not.toContain("gross");
    // A breakfast with no revenue at all: the hotel and the coupons are the sales
    const [b] = readings({ entries: [{ date: "2026-11-24", channel: "store", gross: 0, vat: 0, revenueTotal: 0, nonRevenue: nr(["Breakfast Coupon", 440], ["Welfare (สวัสดิการ)", 220], ["Yuna Breakfast Homa", 9900.12]) }] });
    expect(b.gross).toBe(10340.12);
  });
  it("marks nothing when the AI's own figure was right", () => {
    const [r] = readings({ entries: [{ date: "2026-11-07", channel: "store", gross: 11166.62, vat: 730.53, revenueTotal: 1046.5, nonRevenue: nr(["Yuna Breakfast Homa", 9240.11], ["Breakfast Coupon", 880.01], ["Welfare (สวัสดิการ)", 220]) }] });
    expect([r.gross, r.vat, r.unclear]).toEqual([11166.62, 730.53, []]);
  });
});

describe("non-revenue lines by name (feedback 2026-11-29: welfare and marketing must not count)", () => {
  const nr = (...a: [string, number][]) => a.map(([name, amount]) => ({ name, amount }));
  const entry = { date: "2026-11-26", channel: "store", gross: 0, vat: 0, revenueTotal: 1000 };
  it("says for each line whether it counts, for the review screen", () => {
    const [r] = readings({ entries: [{ ...entry, unclear: ["gross", "vat", "payments", "bills"], nonRevenue: nr(["FB Credit Homa", 200], ["Welfare (สวัสดิการ)", 50], ["Marketing (การตลาด)", 30], ["Breakfast Coupon", 100], ["Yuna Breakfast Homa", 400]) }] });
    expect(r.gross).toBe(1700);
    // every name is known and the figures are printed: only what the app did not work out stays marked
    expect(r.unclear).toEqual(["bills"]);
    expect(r.revenue).toBe(1000);
    expect(r.tenders?.map((t) => [t.name, t.counted, t.sure])).toEqual([
      ["FB Credit Homa", true, true],
      ["Welfare (สวัสดิการ)", false, true],
      ["Marketing (การตลาด)", false, true],
      ["Breakfast Coupon", true, true],
      ["Yuna Breakfast Homa", true, true],
    ]);
  });
  it("leaves a line no rule knows out of the sales and marks the sales to check", () => {
    const [r] = readings({ entries: [{ ...entry, gross: 1000, nonRevenue: nr(["Yuna Breakfast Homa", 400]) }] }, { count: [], skip: [] });
    expect([r.gross, r.tenders?.[0].counted, r.tenders?.[0].sure]).toEqual([1000, false, false]);
    expect(r.unclear).toContain("gross");
  });
  it("follows the company's own words before the built-in ones", () => {
    const [r] = readings({ entries: [{ ...entry, nonRevenue: nr(["Marketing (การตลาด)", 30], ["FB Credit Homa", 200]) }] }, { count: ["Marketing"], skip: ["FB Credit"] });
    expect(r.gross).toBe(1030);
  });
  it("keeps a report whose lines are all still to decide", () => {
    const r = readings({ entries: [{ ...entry, revenueTotal: 0, nonRevenue: nr(["Partner A", 500]) }] }, { count: [], skip: [] });
    expect([r.length, r[0].gross]).toEqual([1, 0]);
  });
});
