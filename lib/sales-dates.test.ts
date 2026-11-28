import { describe, expect, it } from "vitest";
import { readDateBasis, reportDate } from "./sales-dates";

describe("the day a read closing report is saved on", () => {
  const today = "2026-11-29", first = "2026-09-01";
  it("believes a date inside the books, old or new", () => {
    expect(reportDate("2026-11-24", today, first)).toEqual({ date: "2026-11-24", note: null });
    // an old report goes to its old day (owner: "예전 거면 예전으로")
    expect(reportDate("2026-09-11", today, first)).toEqual({ date: "2026-09-11", note: null });
    // the month before the books began may still be filled in
    expect(reportDate("2026-08-15", today, first)).toEqual({ date: "2026-08-15", note: null });
  });
  it("turns a date outside the books round when its day/month swap is inside (the four real cases)", () => {
    expect(reportDate("2026-02-11", today, first)).toEqual({ date: "2026-11-02", note: "swapped" });
    expect(reportDate("2026-04-11", today, first)).toEqual({ date: "2026-11-04", note: "swapped" });
    expect(reportDate("2026-05-11", today, first)).toEqual({ date: "2026-11-05", note: "swapped" });
    expect(reportDate("2026-06-11", today, first)).toEqual({ date: "2026-11-06", note: "swapped" });
    // a day in the future: 3 December read for 12 March is not in the books either way, 12 January 2027 neither
    expect(reportDate("2026-12-03", today, first)).toEqual({ date: "2026-12-03", note: "odd" });
    // tomorrow read for 5 December: the swap (12 May) is outside too → kept, marked
    expect(reportDate("2026-12-05", today, first)).toEqual({ date: "2026-12-05", note: "odd" });
  });
  it("keeps a date it cannot turn round, marked to check", () => {
    expect(reportDate("2019-10-22", today, first)).toEqual({ date: "2019-10-22", note: "odd" });
    expect(reportDate("2026-03-25", today, first)).toEqual({ date: "2026-03-25", note: "odd" });
  });
  it("only refuses the future while the books are still empty", () => {
    expect(reportDate("2026-02-11", today, "")).toEqual({ date: "2026-02-11", note: null });
    expect(reportDate("2026-12-11", "2026-11-12", "")).toEqual({ date: "2026-11-12", note: "swapped" });
  });
  it("uses the upload day when the company chose that", () => {
    expect(reportDate("2026-11-24", today, first, "today")).toEqual({ date: today, note: "today" });
    expect(reportDate("", today, first, "today")).toEqual({ date: today, note: null });
    expect(reportDate(today, today, first, "today")).toEqual({ date: today, note: null });
  });
  it("reads the choice from the settings, the report's date unless told otherwise", () => {
    expect(readDateBasis({ salesDate: "today" })).toBe("today");
    expect(readDateBasis({ salesDate: "x" })).toBe("report");
    expect(readDateBasis(null)).toBe("report");
  });
});
