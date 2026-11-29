// READ ONLY daily look at the live books (owner 2026-11-30: "오늘은 뭐 문제없었는지 체크해"): what came in since
// yesterday, dates outside the books, lines read twice, AI reading failures, and the settings for reading sales reports.
// Prints counts and short ids only; changes nothing.   npx.cmd tsx scripts/daily-check.mts [hours, default 48]
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { elsewherePairs } from "../lib/sales-slips";
import { reportDate } from "../lib/sales-dates";
const env = Object.fromEntries(readFileSync(".env.deploy", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const hours = Number(process.argv[2]) || 48;
const since = new Date(Date.now() - hours * 3600e3).toISOString();
const bkk = (s: string) => new Date(s).toLocaleString("sv-SE", { timeZone: "Asia/Bangkok" }).slice(5, 16);
const today = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const branches = new Map(((await db.from("branches").select("id, name")).data ?? []).map((b) => [b.id as string, String(b.name)]));

const { data: sales, error } = await db.from("sales").select("id, branch_id, sale_date, channel, gross, vat, exempt, bills, doc_from, doc_to, source, part, note, photo_path, created_at, updated_at");
if (error) throw error;
const all = sales ?? [];
console.log(`== sales: ${all.length} lines · today (Bangkok) ${today}`);
const fresh = all.filter((s) => s.created_at >= since).sort((a, b) => a.created_at.localeCompare(b.created_at));
console.log(`saved in the last ${hours} h: ${fresh.length}`);
for (const s of fresh) console.log(`  ${bkk(s.created_at)} · ${branches.get(s.branch_id)} · ${s.sale_date} · ฿${s.gross} · ${s.source}${s.updated_at !== s.created_at ? " · edited " + bkk(s.updated_at) : ""} · ${s.id.slice(0, 8)}`);
const edited = all.filter((s) => s.updated_at >= since && s.created_at < since);
console.log(`older lines edited in the last ${hours} h: ${edited.length}${edited.length ? " — " + edited.map((s) => `${s.sale_date} ${branches.get(s.branch_id)} ฿${s.gross}`).join(", ") : ""}`);

const first = all.map((s) => s.sale_date).filter((d) => d >= "2026-09-01").sort()[0] ?? "";
const odd = all.filter((s) => reportDate(s.sale_date, today, first).note);
console.log(`${odd.length ? "!" : " "} dates outside the books: ${odd.length}${odd.length ? " — " + odd.map((s) => `${s.sale_date} ${branches.get(s.branch_id)} ฿${s.gross} ${s.id.slice(0, 8)}`).join(", ") : ""}`);
const asSale = all.map((s) => ({ id: s.id, branchId: s.branch_id, date: s.sale_date, channel: s.channel, gross: Number(s.gross), vat: Number(s.vat), exempt: Number(s.exempt), bills: s.bills, docFrom: s.doc_from, docTo: s.doc_to, note: s.note, source: s.source, photoPath: s.photo_path, part: s.part }));
const twice = elsewherePairs(asSale as never);
console.log(`${twice.length ? "!" : " "} the same report on two days: ${twice.length}${twice.length ? " — " + twice.map((p) => `${p.first.date} / ${p.second.date} ฿${p.first.gross}`).join(", ") : ""}`);
const vatOff = all.filter((s) => Math.abs(((Number(s.gross) - Number(s.exempt)) * 7) / 107 - Number(s.vat)) > 1);
console.log(`${vatOff.length ? "!" : " "} VAT off by more than ฿1: ${vatOff.length}`);

// Days of the last week without any sales line, per branch that has sold in the last 30 days
const lastWeek = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${today}T00:00:00Z`) - (i + 1) * 864e5).toISOString().slice(0, 10)).reverse();
const monthAgo = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 864e5).toISOString().slice(0, 10);
for (const [id, name] of branches) {
  const mine = all.filter((s) => s.branch_id === id && s.sale_date >= monthAgo);
  if (!mine.length) continue;
  const missing = lastWeek.filter((d) => !mine.some((s) => s.sale_date === d));
  console.log(`  ${name}: last sales day ${mine.map((s) => s.sale_date).sort().pop()} · days without sales in the last 7: ${missing.length ? missing.map((d) => d.slice(5)).join(" ") : "none"}`);
}

const { data: docs } = await db.from("documents").select("id, status, doc_date, net, created_at, deleted_at").gte("created_at", since);
const d = docs ?? [];
console.log(`== documents added in the last ${hours} h: ${d.length} (saved ${d.filter((x) => x.status === "reviewed" && !x.deleted_at).length}, drafts ${d.filter((x) => x.status !== "reviewed" && !x.deleted_at).length}, in the trash ${d.filter((x) => x.deleted_at).length})`);
const health = await db.from("ai_health").select("ok, code, at").gte("at", since);
if (health.error) console.log("ai_health:", health.error.message);
else {
  const h = health.data ?? [], bad = h.filter((x) => !x.ok);
  const codes = new Map<string, number>();
  for (const x of bad) codes.set(x.code, (codes.get(x.code) ?? 0) + 1);
  console.log(`== AI receipt readings in the last ${hours} h: ${h.length} · failed ${bad.length}${bad.length ? " " + JSON.stringify(Object.fromEntries(codes)) : ""}`);
}
const trash = await db.from("trash").select("kind, deleted_at").gte("deleted_at", since);
console.log(`== deleted records kept in the last ${hours} h: ${trash.data?.length ?? 0}${trash.data?.length ? " " + JSON.stringify(trash.data.map((t) => t.kind)) : ""}`);
const extras = ((await db.from("company_settings").select("extras").eq("id", 1).single()).data?.extras ?? {}) as Record<string, unknown>;
console.log(`== reading settings: date basis ${extras.salesDate ?? "report (default)"} · count ${JSON.stringify(extras.salesCount ?? [])} · leave out ${JSON.stringify(extras.salesSkip ?? [])}`);
const sends = await db.from("bot_line_sends").select("sent_at").gte("sent_at", since);
console.log(`== Grok Bot LINE cards sent in the last ${hours} h: ${sends.data?.length ?? "?"}${sends.data?.length ? " at " + sends.data.map((x) => bkk(x.sent_at)).join(", ") : ""}`);
