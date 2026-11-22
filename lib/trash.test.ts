import { describe, expect, it } from "vitest";
import { restoreProblem, trashLine } from "./trash";

describe("deleted records", () => {
  it("shows a sales line by its day, channel, gross and receipt numbers", () => {
    expect(trashLine("sales", { sale_date: "2026-11-05", channel: "grab", gross: 10700, doc_from: "A001", doc_to: "A050" })).toEqual({ date: "2026-11-05", amount: 10700, tag: "grab", text: "A001 – A050", hasFile: false });
    expect(trashLine("sales", { sale_date: "2026-11-05", channel: "store", gross: "5350.50", doc_from: "", doc_to: "" }).amount).toBe(5350.5);
  });
  it("shows a cash line by its day, kind, amount and memo", () => {
    expect(trashLine("cash_moves", { day: "2026-11-06", kind: "out", amount: 320, memo: " ice " })).toEqual({ date: "2026-11-06", amount: 320, tag: "out", text: "ice", hasFile: false });
  });
  it("shows a contract by its title and party, with its money in baht and whether a file is kept", () => {
    expect(trashLine("contracts", { title: "Shop lease", party: "Landlord", amount: 4500000, end_on: "2027-03-31", file_path: "contracts/x/lease.pdf" })).toEqual({ date: "2027-03-31", amount: 45000, tag: null, text: "Shop lease · Landlord", hasFile: true });
    expect(trashLine("contracts", { title: "NDA", party: "", amount: null, end_on: null, start_on: null, file_path: null })).toEqual({ date: null, amount: null, tag: null, text: "NDA", hasFile: false });
  });
  it("tells why a restore was refused", () => {
    expect(restoreProblem({ message: "month_locked: 2026-10 is closed" })).toBe("locked");
    expect(restoreProblem({ code: "23505", message: "duplicate key value violates unique constraint" })).toBe("exists");
    expect(restoreProblem(new Error("network"))).toBe("failed");
  });
});
