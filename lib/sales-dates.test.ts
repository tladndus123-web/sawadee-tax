import { describe, expect, it } from "vitest";
import { booksStart, printedDate, readDateBasis, reportDate } from "./sales-dates";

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
  it("does not take a stray line for the start of the books (the 2026-12-03 case)", () => {
    const real = ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-11-30", "2026-12-01"];
    const stray = ["2026-02-11", "2026-04-11", "2026-05-11", "2026-06-11"];
    expect(booksStart([...stray, ...real])).toBe("2026-09-01");
    // so a 1 December report read as 12 January is turned round again
    expect(reportDate("2026-01-12", "2026-12-03", booksStart([...stray, ...real]))).toEqual({ date: "2026-12-01", note: "swapped" });
    // even with the two lines that were saved wrongly that day
    expect(booksStart(["2025-12-01", "2026-01-12", ...stray, ...real])).toBe("2026-09-01");
    // stray days close together are still not a start when the real run comes later … unless three fall in two weeks
    expect(booksStart(["2026-03-01", "2026-03-20", ...real])).toBe("2026-09-01");
    // new books: fewer than three days → the earliest; none → ""
    expect(booksStart(["2026-12-02", "2026-12-01"])).toBe("2026-12-01");
    expect(booksStart([])).toBe("");
    expect(booksStart(["2026-12-01", "2026-12-01", "2026-12-02", "2026-12-03"])).toBe("2026-12-01");
  });
  it("turns the printed date itself, day first (the 2026-12-03 reports)", () => {
    expect(printedDate("02/12/2026")).toBe("2026-12-02");
    expect(printedDate("01/12/2026")).toBe("2026-12-01");
    expect(printedDate("30/11/2026")).toBe("2026-11-30");
    expect(printedDate(" 2-12-2569 ")).toBe("2026-12-02");
    expect(printedDate("02.12.69")).toBe("2026-12-02");
    expect(printedDate("2/12/26")).toBe("2026-12-02");
    expect(printedDate("2026-12-02")).toBe("2026-12-02");
    expect(printedDate("02/12/2026 - 11:03")).toBe("2026-12-02");
    expect(printedDate("02/12/2026 21:27:05")).toBe("2026-12-02");
    // not such a date → the reader's own date is used
    for (const x of ["", "2 Dec 2026", "12/30/2026", "31/02/2026", "00/12/2026", null, 20261202]) expect(printedDate(x)).toBe("");
  });
});
