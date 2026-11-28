import { describe, expect, it } from "vitest";
import { inLang } from "./line-lang";
import { nightlyWrapUp, uploadCards } from "./sales-uploads";

describe("the nightly sales-upload card", () => {
  const url = "https://app.example/ko/sales";
  it("sends nothing when nothing was uploaded", () => expect(uploadCards([], url)).toEqual([]));
  it("puts one branch's reports of each day together, oldest day first, with the total and a link", () => {
    const [card] = uploadCards(
      [
        { branch: "YUNA SR", date: "2026-11-25", gross: 10120.12 },
        { branch: "YUNA SR", date: "2026-11-24", gross: 10340.12 },
        { branch: "YUNA SR", date: "2026-11-24", gross: 9149.57 },
        { branch: "YUNA SR", date: "2026-11-24", gross: 4222.22 },
      ],
      url,
    );
    expect(inLang(card, "ko").split("\n")).toEqual(["YUNA SR · 오늘 올라온 매출", "4장 · 합계 ฿33,832 (VAT 포함)", "24/11 · 3장: ฿23,712", "25/11 · 1장: ฿10,120", url]);
    expect(inLang(card, "en")).toContain("25/11 · 1 report: ฿10,120");
  });
  it("makes one card per branch, the busiest first, and folds days past ten into one line", () => {
    const many = Array.from({ length: 12 }, (_, i) => ({ branch: "TRUFFLE DONUT", date: `2026-11-${String(i + 1).padStart(2, "0")}`, gross: 1000 }));
    const cards = uploadCards([{ branch: "YUNA 1", date: "2026-11-27", gross: 500 }, ...many], url);
    expect(cards.map((c) => inLang(c, "ko").split("\n")[0])).toEqual(["TRUFFLE DONUT · 오늘 올라온 매출", "YUNA 1 · 오늘 올라온 매출"]);
    expect(inLang(cards[0], "ko").split("\n").slice(-2)).toEqual(["외 2일", url]);
  });
});

describe("the Grok Bot nightly wrap-up is turned off", () => {
  const at = (utc: string) => new Date(`2026-11-28T${utc}:00Z`);
  it("refuses its card by title at any hour, and any agent card from 21:00 Bangkok", () => {
    for (const t of ["오늘 정리", "今日のまとめ", "สรุปวันนี้", "Today", "today's wrap-up"]) expect(nightlyWrapUp(t, at("03:00"))).toBe(true);
    expect(nightlyWrapUp("세금 마감 D-1", at("15:00"))).toBe(true); // 22:00 Bangkok
    expect(nightlyWrapUp("세금 마감 D-1", at("01:30"))).toBe(false); // 08:30 Bangkok
    expect(nightlyWrapUp("세금 마감 D-1", at("13:59"))).toBe(false); // 20:59 Bangkok
  });
});
