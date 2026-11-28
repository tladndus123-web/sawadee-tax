// READ ONLY: the 31 YUNA SR reports — saved sales vs the right answer (revenue + hotel / coupon lines, no welfare /
// marketing) vs what the fixed reading gives now
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const read = (f: string) => Object.fromEntries(readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const env = read(".env.deploy");
process.env.ANTHROPIC_API_KEY ??= read(".env.local").ANTHROPIC_API_KEY;
const { readSalesReport } = await import("../lib/extract-sales");
const { GIVEN_AWAY } = await import("../lib/sales-reading");
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const t = JSON.parse(readFileSync("scripts/fix-coupon-tenders.json", "utf8")) as { id: string; date: string; revenueTotal: number; nonRevenue: { name: string; amount: number }[] }[];
const { data } = await db.from("sales").select("id, gross, photo_path").in("id", t.map((x) => x.id));
let savedOk = 0, readOk = 0;
for (const x of t) {
  const r = data!.find((y) => y.id === x.id)!;
  const right = Math.round((x.revenueTotal + x.nonRevenue.filter((n) => !GIVEN_AWAY.test(n.name)).reduce((a, n) => a + n.amount, 0)) * 100) / 100;
  let f = await db.storage.from("documents").download(r.photo_path);
  for (let i = 0; i < 4 && !f.data; i++) { await new Promise((ok) => setTimeout(ok, 3000)); f = await db.storage.from("documents").download(r.photo_path); }
  if (!f.data) { console.log(`${x.date} ${x.id.slice(0, 8)} photo did not open (${f.error?.message})`); continue; }
  const out = await readSalesReport(Buffer.from(await f.data.arrayBuffer()), "image/jpeg", undefined, 1, { count: ["Homa"], skip: [] });
  if (!out.ok) console.log(`   reading failed: ${out.code} ${out.detail ?? ""}`);
  const got = out.ok ? out.readings.reduce((a, y) => a + y.gross, 0) : NaN;
  const s = Math.abs(Number(r.gross) - right) < 0.02, g = Math.abs(got - right) < 0.02;
  const unsure = out.ok ? out.readings.flatMap((y) => (y.tenders ?? []).filter((t) => !t.sure).map((t) => t.name)) : [];
  const flagged = out.ok && out.readings.some((y) => y.unclear.includes("gross"));
  if (unsure.length || flagged) console.log(`   marked to check${unsure.length ? ": unknown " + unsure.join(", ") : ""}`);
  savedOk += +s; readOk += +g;
  console.log(`${x.date} ${x.id.slice(0, 8)} right ฿${right} · saved ฿${r.gross} ${s ? "✓" : "✗"} · new reading ฿${got} ${g ? "✓" : "✗"}`);
}
console.log(`saved figures right: ${savedOk}/${t.length} · new reading right: ${readOk}/${t.length}`);
