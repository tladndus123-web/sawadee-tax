// Owner-approved fix (2026-11-29: "날짜가 다른 날로 들어간 … 심각한 문제"): four sales lines were saved with day and month
// swapped (reports of 02/11, 04/11, 05/11 and 06/11/2026 saved as February, April, May and June). Each report is already
// in on its real day (three as the same line, the fourth inside that day's POS file total), checked on the photos, so
// the stray copies are removed. A removed line is kept in the trash table (설정 → 삭제한 기록) and can be put back.
//
//   npx.cmd tsx scripts/fix-swapped-sales.mts            → only lists what it would remove
//   npx.cmd tsx scripts/fix-swapped-sales.mts --apply    → removes them
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const env = Object.fromEntries(readFileSync(".env.deploy", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const apply = process.argv.includes("--apply");
const STRAY = [
  { id: "86d7b324", date: "2026-02-11", real: "2026-11-02", gross: 15050 },
  { id: "19ce752e", date: "2026-04-11", real: "2026-11-04", gross: 13564 },
  { id: "57268b79", date: "2026-05-11", real: "2026-11-05", gross: 14654.9 },
  { id: "6752749c", date: "2026-06-11", real: "2026-11-06", gross: 1251.9 },
  // 2026-12-03: the 1 December report of TRUFFLE DONUT (36 bills) was saved twice on wrong dates before it was typed in
  // on its real day — the February stray line above had made 12 January look like a day inside the books
  { id: "7f2b7388", date: "2026-01-12", real: "2026-12-01", gross: 9106 },
  { id: "abc46d74", date: "2025-12-01", real: "2026-12-01", gross: 9106 },
  // the 2 December report (33 bills), saved on 2025-12-02 and then put in again on its real day
  { id: "acec4d9e", date: "2025-12-02", real: "2026-12-02", gross: 9506 },
];
const { data, error: e0 } = await db.from("sales").select("id, sale_date, gross, branch_id, channel").in("sale_date", STRAY.flatMap((s) => [s.date, s.real]));
if (e0) throw e0;
let gone = 0;
for (const s of STRAY) {
  const line = (data ?? []).find((r) => r.id.startsWith(s.id) && r.sale_date === s.date && Math.abs(Number(r.gross) - s.gross) < 0.01);
  if (!line) { console.log(`${s.date}: not found as expected, left alone`); continue; }
  const real = (data ?? []).filter((r) => r.sale_date === s.real && r.branch_id === line.branch_id && r.channel === line.channel);
  if (!real.length) { console.log(`${s.date}: nothing on ${s.real}, left alone`); continue; }
  if (!apply) { console.log(`${s.date} ฿${line.gross}: would be removed (its report is in on ${s.real}: ${real.map((r) => "฿" + r.gross).join(", ")})`); continue; }
  const { data: out, error } = await db.from("sales").delete().eq("id", line.id).select("id");
  if (error || !out?.length) { console.log(`${s.date}: NOT removed (${error?.message ?? "no row"})`); continue; }
  gone += Number(line.gross);
  console.log(`${s.date} ฿${line.gross}: removed (its report is in on ${s.real}: ${real.map((r) => "฿" + r.gross).join(", ")})`);
}
if (apply) console.log(`removed ฿${gone.toFixed(2)} of sales that never happened in those months — kept in 설정 → 삭제한 기록`);
