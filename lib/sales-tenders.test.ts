import { describe, expect, it } from "vitest";
import { classifyTender, readTenderRules, rememberTender, tenderGross } from "./sales-tenders";

describe("which non-revenue payment lines are sales", () => {
  it("counts what is billed to someone and leaves out what is given away", () => {
    for (const n of ["Breakfast Coupon", "FB Credit Homa", "FB Credit Hirona", "City Ledger", "Room Charge", "คูปองอาหารเช้า", "Gift Voucher"]) expect(classifyTender(n), n).toEqual({ counted: true, sure: true });
    for (const n of ["Welfare (สวัสดิการ)", "Marketing (การตลาด)", "Staff Meal", "Complimentary", "Entertain", "FOC", "Owner", "Test"]) expect(classifyTender(n), n).toEqual({ counted: false, sure: true });
  });
  it("does not guess a name it does not know", () => {
    expect(classifyTender("Yuna Breakfast Homa")).toEqual({ counted: false, sure: false });
    expect(classifyTender("Yuna Breakfast Homa", { count: ["homa"], skip: [] })).toEqual({ counted: true, sure: true });
  });
  it("lets the company's never-count words win over everything", () => {
    expect(classifyTender("Breakfast Coupon", { count: ["Coupon"], skip: ["Breakfast Coupon"] })).toEqual({ counted: false, sure: true });
  });
  it("reads the words from the settings and ignores anything odd", () => {
    expect(readTenderRules({ salesCount: ["Homa", " Homa ", "", 5, "x"], salesSkip: "Welfare", waste: true })).toEqual({ count: ["Homa"], skip: [] });
    expect(readTenderRules(null)).toEqual({ count: [], skip: [] });
  });
  it("remembers a choice made on the review screen, once", () => {
    const a = rememberTender({ count: [], skip: [] }, "Yuna Breakfast Homa", true);
    expect(a).toEqual({ count: ["Yuna Breakfast Homa"], skip: [] });
    expect(rememberTender(a, "Yuna Breakfast Homa", true)).toBe(a);
    // changing one's mind moves the name
    expect(rememberTender(a, "Yuna Breakfast Homa", false)).toEqual({ count: [], skip: ["Yuna Breakfast Homa"] });
    // a built-in rule already says so: nothing to remember
    const none = { count: [], skip: [] };
    expect(rememberTender(none, "Welfare (สวัสดิการ)", false)).toBe(none);
    // but going against a built-in rule is remembered
    expect(rememberTender(none, "Marketing (การตลาด)", true)).toEqual({ count: ["Marketing (การตลาด)"], skip: [] });
  });
  it("adds the printed revenue and the counted lines to the satang", () => {
    expect(tenderGross(7052.37, [{ amount: 2097.2, counted: true }, { amount: 1230.5, counted: false }, { amount: 267.5, counted: false }])).toBe(9149.57);
    expect(tenderGross(0, [{ amount: 0.1, counted: true }, { amount: 0.2, counted: true }])).toBe(0.3);
  });
});
