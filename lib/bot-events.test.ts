import { describe, expect, it } from "vitest";
import { claimEvent, isPrivateIp, safeWebhookUrl, testEvent } from "./bot-events-server";
import { skillMarkdown } from "./bot-skill";
import type { Claim } from "./expenses";

const claim = { id: "c1", userId: "u1", name: "Kong", day: "2026-11-08", seller: "Air service", amount: 800000, category: "repair", note: "aircon", photoPath: null, photoHash: null, status: "pending" } as unknown as Claim;

describe("events for Grok Bot", () => {
  it("a new claim: who, how much, where to decide", () => {
    const ev = claimEvent(claim, 3, "https://x.app");
    expect(ev.event).toBe("claim");
    expect(ev.title).toContain("Kong");
    expect(ev.title).toContain("฿8,000");
    expect(ev.lines.join("\n")).toContain("Waiting for approval now: 3");
    expect(ev.open).toBe("https://x.app/expenses");
    expect(ev.data).toMatchObject({ claimId: "c1", amountBaht: 8000 });
  });
  it("the test event says what will come", () => {
    expect(testEvent("https://x.app")).toMatchObject({ event: "test", open: "https://x.app/" });
  });
  it("accepts only public https webhook URLs and rejects loopback, private IPs and our own origin", () => {
    expect(safeWebhookUrl("https://hooks.x.ai/r/123", "https://thai-receipt-ledger.vercel.app")?.host).toBe("hooks.x.ai");
    expect(safeWebhookUrl("http://hooks.x.ai/r/123", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(safeWebhookUrl("https://localhost/hook", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(safeWebhookUrl("https://127.0.0.1/hook", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(safeWebhookUrl("https://169.254.169.254/latest/meta-data", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(safeWebhookUrl("https://[::1]/hook", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(safeWebhookUrl("https://thai-receipt-ledger.vercel.app/api/mcp", "https://thai-receipt-ledger.vercel.app")).toBeNull();
    expect(isPrivateIp("10.0.0.5")).toBe(true);
    expect(isPrivateIp("172.20.1.1")).toBe(true);
    expect(isPrivateIp("192.168.1.1")).toBe(true);
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("93.184.216.34")).toBe(false);
  });
});

describe("the skill for Grok Bot", () => {
  it("names every tool and the rules", () => {
    const md = skillMarkdown("https://x.app");
    expect(md.startsWith("---\nname: sawadee-tax\n")).toBe(true);
    for (const tool of ["day_summary", "books_overview", "calendar", "tax_return_numbers", "find_documents", "supplier_summary", "unusual_things", "price_rises", "sales_detail", "add_calendar_date", "remove_calendar_date", "add_document_note", "add_receipt", "set_event_webhook", "send_line_to_owner"]) expect(md).toContain(`**${tool}**`);
    expect(md).toContain("https://x.app/api/mcp");
    expect(md).toContain("DRAFT");
  });
});
