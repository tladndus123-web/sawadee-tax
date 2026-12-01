// Server part of the LINE AI assistant (lib/assistant.ts): a compact picture of the company's books for the model,
// the recent conversation, the monthly limit of the long analyses, and the answer.

import Anthropic from "@anthropic-ai/sdk";
import { isUnpaid, monthKey } from "./archive";
import {
  APP_MODEL,
  appSystem,
  DEEP_MARK,
  DEEP_MODEL,
  DEEP_PER_MONTH,
  deepSystem,
  HISTORY_HOURS,
  HISTORY_TURNS,
  QUICK_MODEL,
  quickSystem,
  wantsDeep,
  chatText,
  type AiCard,
  cardText,
  parseCard,
} from "./assistant";
import { serverCategories } from "./categories-server";
import { parseDocuments } from "./attendance";
import { calendarItems, type CalEvent, daysTo } from "./company-calendar";
import { rowToClaim } from "./expenses";
import { monthCosts } from "./cost-split";
import { summarize, vatFiling } from "./dashboard";
import { foodCostPct, ledger, type LedgerData, salesOf, shiftMonth, sumOf, type Admin } from "./line-ask-server";
import { priceRises } from "./price-watch";
import { type Branch, branchSummaries } from "./branches";
import { costInputs } from "./month-end-server";
import { cashCostLines } from "./petty-cash";
import { fixedForMonth } from "./fixed-costs";
import { todayBangkok } from "./thai-tax";
import { allRows } from "./fetch-all";
import { extrasLines } from "./assistant-extras";
import { rowToContract } from "./contracts";
import { readFoodFeatures } from "./food-features";
import { rowToWaste } from "./waste";

const r0 = (n: number) => Math.round(n);

/** The books as short lines of text: last months, recent days, branches, unpaid bills, vendors, price rises, VAT, payroll */
export async function booksContext(admin: Admin, today: string, deep: boolean, appUrl = "", preloaded?: LedgerData): Promise<string> {
  const month = today.slice(0, 7);
  const months = Array.from({ length: deep ? 6 : 3 }, (_, i) => shiftMonth(month, -i)).reverse();
  const first = `${months[0]}-01`;
  const [{ saved, taxId, company }, branches, cats, payroll, ownTargets, inputs] = await Promise.all([
    preloaded ?? ledger(admin),
    admin.from("branches").select("id, no, name, sales_target").order("sort"),
    serverCategories(),
    allRows<Record<string, unknown>>(() => admin.from("payroll_lines").select("id, month, gross, net, wht, ss_employee, ss_employer").in("month", months)),
    admin.from("branch_targets").select("branch_id, amount").eq("month", month),
    // Labour typed in, fixed costs without an invoice, petty cash, stock: the same as the dashboard and the P&L
    costInputs(admin),
  ]);
  const sales = inputs.sales
    .filter((s) => s.date >= first && s.date <= today)
    .map((s) => ({ branch_id: s.branchId, sale_date: s.date, channel: s.channel, gross: s.gross, vat: s.vat, bills: s.bills }));
  // This month's target per branch: its own for the month, else the standing one (sales without VAT)
  const targetOf = (b: { id: unknown; sales_target: unknown }) =>
    Number((ownTargets.data ?? []).find((t) => t.branch_id === b.id)?.amount ?? b.sales_target) || 0;
  const docs = saved.map((d) => d.doc);
  const catName = (k: string) => {
    const c = cats.find((x) => x.key === k);
    return c?.name?.en || c?.name?.ja || c?.name?.th || k;
  };
  const branchName = (id: string | null) => {
    const b = (branches.data ?? []).find((x) => x.id === id);
    return b ? (b.name as string) || (b.no === "00000" ? "Head office" : `Branch ${b.no}`) : "Head office";
  };

  const lines: string[] = [`# ${company || "Our company"} — books as of ${today} (Bangkok)`];
  lines.push(`Branches (write "Head office" in the reader's language): ${(branches.data ?? []).map((b) => `${branchName(b.id as string)}${targetOf(b) ? ` (target this month ${r0(targetOf(b))} without VAT)` : ""}`).join(", ") || "one"}`);

  lines.push("", "## By month (sales gross incl. VAT; purchases = documents' net totals)");
  for (const m of months) {
    const rows = sales.filter((r) => String(r.sale_date).startsWith(m));
    const s = summarize(saved, m, taxId, today);
    const byCat = [...monthCosts(docs, m, taxId).byCategory.entries()].sort((a, b) => b[1] - a[1]).slice(0, deep ? 10 : 6);
    const food = await foodCostPct(admin, docs, m, taxId);
    const pay = (payroll.data ?? []).filter((p) => p.month === m);
    lines.push(
      `${m}${m === month ? " (so far)" : ""}: sales ${r0(sumOf(rows, "gross"))} (VAT ${r0(sumOf(rows, "vat"))}, ${new Set(rows.map((r) => r.sale_date)).size} days) · purchases ${r0(s.total)} (${s.count} docs) · claimable input VAT ${r0(s.claimableVat)} · food cost ${food ?? "?"}%` +
        (pay.length ? ` · payroll gross ${r0(sumOf(pay, "gross"))}, withholding ${r0(sumOf(pay, "wht"))}, social security ${r0(sumOf(pay, "ss_employee") + sumOf(pay, "ss_employer"))}` : "") +
        (byCat.length ? `\n  costs by category: ${byCat.map(([k, v]) => `${catName(k)} ${r0(v / 100)}`).join(", ")}` : ""),
    );
  }

  // Profit as the dashboard and the P&L show it: sales without VAT − costs − labour, per branch too
  const brs = (branches.data ?? []).map(
    (b, i): Branch => ({ id: b.id as string, no: b.no as string, name: (b.name as string) ?? "", sort: i, color: "", closedDays: [], salesTarget: Number(b.sales_target) || 0 }),
  );
  const costLines = [...inputs.fixed, ...cashCostLines(inputs.cash)];
  const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part / whole) * 1000) / 10}%` : "—");
  lines.push(
    "",
    "## Profit by month (as on the dashboard: sales without VAT; costs = purchases + fixed costs without an invoice (rent, internet …) + petty cash, stock change counted; labour = wages + social security typed in on the sales screen (cost control) or from saved payroll; profit = sales − costs − labour; labour % and costs % are of sales without VAT)",
  );
  for (const m of months) {
    const { rows, total } = branchSummaries(brs, docs, inputs.sales, m, taxId, inputs.labor, costLines, inputs.stock);
    const fixedM = r0([...fixedForMonth(inputs.fixed, m).values()].reduce((a, v) => a + v, 0) / 100);
    const one = (name: string, r: typeof total) =>
      `${name}: sales ${r0(r.salesValue)} · costs ${r0(r.purchasesCost)} (${pct(r.purchasesCost, r.salesValue)}) · labour ${r0(r.labor)} (${pct(r.labor, r.salesValue)}) · profit ${r0(r.profit)} (margin ${pct(r.profit, r.salesValue)})`;
    lines.push(`${m}${m === month ? " (so far)" : ""} — ${one("all branches", total)}${fixedM ? ` · of the costs, fixed costs ${fixedM}` : ""}`);
    if (rows.length > 1) for (const row of rows) if (row.result.salesValue || row.result.purchasesCost || row.result.labor) lines.push(`  ${one(branchName(row.branch.id), row.result)}`);
  }
  const labourMonths = months.filter((m) => inputs.labor.some((l) => l.month === m));
  lines.push(
    labourMonths.length
      ? `Labour is typed in for: ${labourMonths.join(", ")}.`
      : "No labour typed in for these months yet (it is typed in on the sales screen under cost control, or comes from saved payroll).",
  );
  lines.push("When naming screens or buttons, describe them in the reader's language; never quote English button names.");

  // Day by day from the start of last month (long analyses: three months), with the sales channels per month
  const since = `${shiftMonth(month, deep ? -2 : -1)}-01`;
  const recent = new Map<string, number>();
  for (const r of sales.filter((x) => String(x.sale_date) >= since)) recent.set(r.sale_date as string, (recent.get(r.sale_date as string) ?? 0) + Number(r.gross));
  if (recent.size) {
    const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    lines.push("", `## Daily sales since ${since} (gross)`, [...recent.entries()].sort().map(([d, g]) => `${d.slice(5)} ${wd[new Date(`${d}T00:00:00Z`).getUTCDay()]} ${r0(g)}`).join(" · "));
  }
  const byChannel = new Map<string, Map<string, number>>();
  sales.forEach((r) => {
    const m = String(r.sale_date).slice(0, 7);
    const ch = String(r.channel ?? "store");
    const mm = byChannel.get(m) ?? new Map<string, number>();
    mm.set(ch, (mm.get(ch) ?? 0) + Number(r.gross));
    byChannel.set(m, mm);
  });
  if ([...byChannel.values()].some((m) => m.size > 1))
    lines.push("", "## Sales by channel (store, delivery apps)", ...[...byChannel.entries()].sort().map(([m, chs]) => `${m}: ${[...chs.entries()].map(([c, v]) => `${c} ${r0(v)}`).join(", ")}`));

  const byBranch = new Map<string, number>();
  for (const r of sales.filter((x) => String(x.sale_date).startsWith(month))) {
    const k = branchName(r.branch_id as string | null);
    byBranch.set(k, (byBranch.get(k) ?? 0) + Number(r.gross));
  }
  if (byBranch.size > 1) lines.push("", "## Sales this month by branch", [...byBranch.entries()].map(([k, v]) => `${k} ${r0(v)}`).join(" · "));

  const unpaid = saved
    .filter((d) => isUnpaid(d.doc))
    .sort((a, b) => (a.doc.dueDate || "9999").localeCompare(b.doc.dueDate || "9999"))
    .slice(0, deep ? 30 : 15);
  if (unpaid.length) lines.push("", "## Unpaid bills (soonest due first)", ...unpaid.map((d) => `${d.doc.seller.name.en || d.doc.seller.name.th} ${r0(d.doc.totals.net)} due ${d.doc.dueDate || "—"} (doc ${d.doc.docNo}, ${d.doc.date})`));

  const vendors = new Map<string, number>();
  for (const d of saved.filter((x) => monthKey(x.doc) === month)) {
    const k = d.doc.seller.name.en || d.doc.seller.name.th || "?";
    vendors.set(k, (vendors.get(k) ?? 0) + d.doc.totals.net);
  }
  if (vendors.size) lines.push("", "## Biggest suppliers this month", [...vendors.entries()].sort((a, b) => b[1] - a[1]).slice(0, deep ? 15 : 8).map(([k, v]) => `${k} ${r0(v)}`).join(" · "));

  const rises = priceRises(docs, month).slice(0, deep ? 15 : 8);
  if (rises.length) lines.push("", "## Price rises this month (vs the previous purchase)", ...rises.map((r) => `${r.item} from ${r.vendorName.en || r.vendorName.th}: ${(r.before / 100).toFixed(2)} → ${(r.now / 100).toFixed(2)} per ${r.unit || "unit"} (+${r.pct}%)`));

  const f = vatFiling(today);
  const fs = summarize(saved, f.month, taxId, today);
  const fSales = sales.filter((r) => String(r.sale_date).startsWith(f.month));
  lines.push(
    "",
    "## Filing",
    `VAT return ภ.พ.30 for ${f.month}: due ${f.onlineOnly ? f.dueOnline : f.due} (${f.daysLeft} days), output VAT ${r0(sumOf(fSales, "vat"))}, claimable input VAT ${r0(fs.claimableVat)}, documents with warnings ${fs.toCheck}.`,
    `Payroll / withholding returns (ภ.ง.ด.1, ภ.ง.ด.3/53, สปส.1-10) for last month are due on the 7th (paper) / 15th (online).`,
  );
  // The screens added 2026-11-18: bills to pay by due date, the tax month's returns, contracts, and the restaurant
  // extras while they are on (lib/assistant-extras)
  lines.push(...(await extrasFor(admin, today, appUrl, saved, sales, payroll.data ?? [])));
  if (appUrl) {
    const last = shiftMonth(month, -1);
    lines.push(
      "",
      "## App pages (give the link when someone asks for a list, a report or a file)",
      `Sales report, day by day, printable / Excel: ${appUrl}/sales/report/${last} (last month), ${appUrl}/sales/report/${month} (this month)`,
      `Purchase ledger report (VAT): ${appUrl}/ledger/report/${last} (last month), ${appUrl}/ledger/report/${month} (this month)`,
      `Profit and loss: ${appUrl}/sales/pl · Ledger: ${appUrl}/ledger · Withholding list: ${appUrl}/ledger/wht/${last} · Payroll: ${appUrl}/payroll`,
      `The purchase ledger Excel also comes in this chat with the word "엑셀" / "Excel".`,
    );
  }
  return lines.join("\n");
}

/** The data the added screens need, read with the same (scoped) client as the books */
async function extrasFor(
  admin: Admin,
  today: string,
  appUrl: string,
  saved: { id: string; doc: import("./types").LedgerDoc }[],
  sales: { branch_id: string; sale_date: string; gross: number; vat: number }[],
  payroll: Record<string, unknown>[],
): Promise<string[]> {
  try {
    const month = today.slice(0, 7);
    const [settings, done, contracts, waste, cats, branches] = await Promise.all([
      admin.from("company_settings").select("extras").eq("id", 1).maybeSingle(),
      admin.from("calendar_done").select("key"),
      admin.from("contracts").select("*"),
      admin.from("waste_logs").select("*").gte("day", `${shiftMonth(month, -1)}-01`),
      admin.from("categories").select("key, food_cost"),
      admin.from("branches").select("closed_days"),
    ]);
    const closedLists = (branches.data ?? []).map((b) => ((b.closed_days as number[] | null) ?? []).map(Number));
    return extrasLines({
      today,
      appUrl,
      saved,
      sales: sales.map((s) => ({ branchId: s.branch_id, date: s.sale_date, gross: Number(s.gross) || 0, vat: Number(s.vat) || 0 })),
      payroll: payroll.map((p) => ({ month: String(p.month), wht: Number(p.wht) || 0, ssEmployee: Number(p.ss_employee) || 0, ssEmployer: Number(p.ss_employer) || 0 })),
      done: new Set((done.data ?? []).map((r) => r.key as string)),
      contracts: (contracts.data ?? []).map((r) => rowToContract(r as Record<string, unknown>)),
      waste: (waste.data ?? []).map((r) => rowToWaste(r as Record<string, unknown>)),
      features: readFoodFeatures(settings.data?.extras),
      // Built-in food cost keys when the table says nothing (food, supplies), as the cost card does
      foodKeys: new Set((cats.data ?? []).length ? (cats.data ?? []).filter((c) => c.food_cost).map((c) => c.key as string) : ["food", "supplies"]),
      closedDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => closedLists.length > 0 && closedLists.every((c) => c.includes(d))),
    });
  } catch (e) {
    // The books answer without these rather than not at all
    console.error("[assistant] extras", e instanceof Error ? e.message : e);
    return [];
  }
}

let client: Anthropic | null = null;
const reply = (res: Anthropic.Message) => res.content.map((b) => (b.type === "text" ? b.text : "")).join("");

export interface AssistantAnswer {
  /** The dashboard card, or null when the model did not answer with one (then `text` is sent) */
  card: AiCard | null;
  text: string;
  model: string;
  /** This month's long analyses so far, when this answer was one */
  deepCount: number | null;
  /** The long analysis was wanted but this month's are used up */
  deepUsedUp: boolean;
}

/**
 * One answer. `onDeep` runs before a long analysis starts (to tell the person it takes a moment).
 * The conversation of the last day goes along so follow-up questions make sense.
 */
export async function answer(admin: Admin, userId: string, question: string, onDeep: (n: number) => Promise<void>, appUrl = "", today = todayBangkok()): Promise<AssistantAnswer> {
  client ??= new Anthropic({ maxRetries: 2 });
  const since = new Date(Date.now() - HISTORY_HOURS * 3_600_000).toISOString();
  const { data: turns } = await admin
    .from("assistant_turns")
    .select("role, content")
    .eq("user_id", userId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(HISTORY_TURNS);
  // Oldest first, starting with a question
  const history = ((turns ?? []) as { role: "user" | "assistant"; content: string }[]).reverse();
  while (history.length && history[0].role !== "user") history.shift();
  const messages: Anthropic.MessageParam[] = [...history.map((t) => ({ role: t.role, content: t.content })), { role: "user", content: question }];

  const booksData = await ledger(admin);
  const quickContext = await booksContext(admin, today, false, appUrl, booksData);
  const quick = await client.messages.create({
    model: QUICK_MODEL,
    max_tokens: 3000,
    system: [{ type: "text", text: quickSystem(quickContext), cache_control: { type: "ephemeral" } }],
    messages,
  });
  let text = reply(quick);
  let model = QUICK_MODEL;
  let deepCount: number | null = null;
  let deepUsedUp = false;

  if (wantsDeep(text)) {
    const { data: n, error } = await admin.rpc("assistant_claim", { p_month: today.slice(0, 7), p_model: DEEP_MODEL, p_limit: DEEP_PER_MONTH });
    if (error) throw error;
    if (Number(n) > 0) {
      deepCount = Number(n);
      await onDeep(deepCount);
      const deep = await client.messages.create({
        model: DEEP_MODEL,
        max_tokens: 8000,
        output_config: { effort: "medium" },
        system: [{ type: "text", text: deepSystem(await booksContext(admin, today, true, appUrl, booksData)), cache_control: { type: "ephemeral" } }],
        messages,
      });
      text = reply(deep);
      model = DEEP_MODEL;
    } else {
      // Used up: Haiku answers as well as it can, in short
      deepUsedUp = true;
      const again = await client.messages.create({
        model: QUICK_MODEL,
        max_tokens: 3000,
        system: [{ type: "text", text: quickSystem(quickContext), cache_control: { type: "ephemeral" } }],
        messages: [...messages.slice(0, -1), { role: "user", content: `${question}\n\n(Answer it yourself as well as you can in a short form; do not reply ${DEEP_MARK}.)` }],
      });
      text = reply(again).replace(DEEP_MARK, "");
    }
  }
  const card = parseCard(text, appUrl);
  text = card ? cardText(card) : chatText(text);

  await admin.from("assistant_turns").insert([
    { user_id: userId, role: "user", content: question.slice(0, 8000) },
    { user_id: userId, role: "assistant", content: text.slice(0, 8000), model },
  ]);
  // Count the quick answers too (no limit), so the month's use can be seen
  if (model === QUICK_MODEL) await admin.rpc("assistant_claim", { p_month: today.slice(0, 7), p_model: QUICK_MODEL, p_limit: 1_000_000 });
  // Older than 30 days: gone
  await admin.from("assistant_turns").delete().lt("created_at", new Date(Date.now() - 30 * 86_400_000).toISOString());
  return { card, text, model, deepCount, deepUsedUp };
}

// ── The assistant inside the app (owner, 2026-10-27): Sonnet 5.5, the books + the calendar ────────────────────────

/** What is coming (45 days), what was missed, staff expense claims, drafts and days without sales */
export async function calendarContext(admin: Admin, today: string, preloaded?: LedgerData): Promise<string> {
  const to = new Date(Date.parse(`${today}T00:00:00Z`) + 45 * 86_400_000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const [{ saved, drafts }, ev, dn, staff, claims, sales, shops] = await Promise.all([
    preloaded ?? ledger(admin, { includeItems: false }),
    admin.from("calendar_events").select("id, title, date, repeat, remind_days, note, amount"),
    admin.from("calendar_done").select("key"),
    admin.from("employees").select("id, name, end_date, documents"),
    allRows<Record<string, unknown>>(() => admin.from("expense_claims").select("*")),
    salesOf(admin, `${today.slice(0, 7)}-01`, today),
    admin.from("branches").select("closed_days"),
  ]);
  const events: CalEvent[] = (ev.data ?? []).map((r) => ({ id: r.id as string, title: r.title as string, date: r.date as string, repeat: r.repeat as CalEvent["repeat"], remindDays: Number(r.remind_days) || 0, note: (r.note as string) ?? "", amount: r.amount === null ? null : Number(r.amount) }));
  const items = calendarItems({
    from,
    to,
    vatRegistered: null,
    payroll: (staff.data ?? []).length > 0,
    employees: (staff.data ?? []).map((e) => ({ id: e.id as string, name: e.name as string, endDate: (e.end_date as string | null) ?? "", documents: parseDocuments(e.documents) })),
    bills: saved.filter((d) => isUnpaid(d.doc) && d.doc.dueDate).map((d) => ({ id: d.id, seller: d.doc.seller.name.en || d.doc.seller.name.th || "?", dueDate: d.doc.dueDate, net: d.doc.totals.net })),
    events,
    done: new Set((dn.data ?? []).map((r) => r.key as string)),
  }).filter((i) => !i.done && (i.date >= today || i.kind !== "bill"));
  const lines = ["", `## Calendar (${from} – ${to}; not yet done; dates already moved to working days)`];
  for (const i of items) {
    const left = daysTo(today, i.date);
    const what = i.kind === "event" ? `company date: ${i.title}` : i.kind === "bill" ? `bill to pay: ${i.title}` : i.kind === "doc" ? `staff paper expires: ${i.title}` : `tax filing ${i.kind}${i.period ? ` for ${i.period}` : ""}`;
    lines.push(`${i.date} (${left < 0 ? `${-left} days late` : left === 0 ? "today" : `in ${left} days`}) ${what}${i.amount ? ` ${r0(i.amount)}` : ""}`);
  }
  if (!items.length) lines.push("Nothing due.");
  const cs = (claims.data ?? []).map((r) => rowToClaim(r as Record<string, unknown>));
  const pending = cs.filter((c) => c.status === "pending");
  const owed = cs.filter((c) => c.status === "approved");
  lines.push(
    "",
    "## Staff expense claims (app page /expenses)",
    `Waiting for approval: ${pending.length} (${r0(pending.reduce((a, c) => a + c.amount, 0) / 100)}) · approved, to pay back: ${owed.length} (${r0(owed.reduce((a, c) => a + c.amount, 0) / 100)})`,
    ...pending.slice(0, 10).map((c) => `- ${c.name}: ${c.seller || "—"} ${r0(c.amount / 100)} on ${c.day}`),
  );
  const days = new Set(sales.map((r) => r.sale_date as string));
  const missing: string[] = [];
  // A weekday every branch is closed on is not a missing day (owner 2026-11-18: "휴무일을 매출 누락으로 보지 않기")
  const closedLists = (shops.data ?? []).map((b) => ((b.closed_days as number[] | null) ?? []).map(Number));
  const allClosed = (d: string) => closedLists.length > 0 && closedLists.every((c) => c.includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  for (let d = `${today.slice(0, 7)}-01`; d < today; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) if (!days.has(d) && !allClosed(d)) missing.push(d.slice(5));
  lines.push("", "## To tidy up", `Draft documents not saved yet: ${drafts.length}`, `Days this month without sales entered (before today): ${missing.length ? missing.join(", ") : "none"}`);
  return lines.join("\n");
}

export interface AppAnswer {
  card: AiCard | null;
  text: string;
}

/** One answer inside the app (admins): Sonnet, with the conversation of the last day (shared with LINE) */
export async function answerInApp(admin: Admin, userId: string, question: string, appUrl: string, today = todayBangkok()): Promise<AppAnswer> {
  client ??= new Anthropic({ maxRetries: 2 });
  const { data: n, error } = await admin.rpc("assistant_claim", { p_month: today.slice(0, 7), p_model: APP_MODEL, p_limit: DEEP_PER_MONTH });
  if (error) throw error;
  if (!(Number(n) > 0)) throw new Error("used up");
  const since = new Date(Date.now() - HISTORY_HOURS * 3_600_000).toISOString();
  const [{ data: turns }, booksData] = await Promise.all([
    admin.from("assistant_turns").select("role, content").eq("user_id", userId).gte("created_at", since).order("created_at", { ascending: false }).limit(HISTORY_TURNS),
    ledger(admin),
  ]);
  const [books, cal] = await Promise.all([
    booksContext(admin, today, true, appUrl, booksData),
    calendarContext(admin, today, booksData),
  ]);
  const history = ((turns ?? []) as { role: "user" | "assistant"; content: string }[]).reverse();
  while (history.length && history[0].role !== "user") history.shift();
  const res = await client.messages.create({
    model: APP_MODEL,
    max_tokens: 6000,
    output_config: { effort: "low" },
    system: [{ type: "text", text: appSystem(books + "\n" + cal, today), cache_control: { type: "ephemeral" } }],
    messages: [...history.map((t) => ({ role: t.role, content: t.content })), { role: "user", content: question }],
  });
  const raw = reply(res);
  const card = parseCard(raw, appUrl);
  const text = card ? cardText(card) : chatText(raw);
  await admin.from("assistant_turns").insert([
    { user_id: userId, role: "user", content: question.slice(0, 8000) },
    { user_id: userId, role: "assistant", content: text.slice(0, 8000), model: APP_MODEL },
  ]);
  return { card, text };
}
