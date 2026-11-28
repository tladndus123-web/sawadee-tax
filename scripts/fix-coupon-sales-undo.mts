// Undo (owner 2026-11-28): the 22 lines raised on 2026-11-28 had staff welfare / marketing added, not coupons — the
// old figures were right. Puts back the sales and VAT from the backup, only where the line still holds the raised figure.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const env = Object.fromEntries(readFileSync(".env.deploy", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const backup = JSON.parse(readFileSync("scripts/fix-coupon-sales-backup-1795849632020.json", "utf8")) as { id: string; gross: number; vat: number }[];
const raised = new Map((JSON.parse(readFileSync("scripts/fix-coupon-sales-plan.json", "utf8")) as { id: string; gross: number }[]).map((p) => [p.id, p.gross]));
const { data } = await db.from("sales").select("id, sale_date, gross, vat, created_at").in("id", backup.map((b) => b.id));
let back = 0;
for (const b of backup) {
  const r = data!.find((x) => x.id === b.id)!;
  if (Math.abs(Number(r.gross) - (raised.get(b.id) ?? -1)) > 0.01) { console.log(`  ${r.sale_date}: ฿${r.gross} is not the raised figure, left alone`); continue; }
  const { error } = await db.from("sales").update({ gross: b.gross, vat: b.vat }).eq("id", b.id);
  if (!error) back += Number(r.gross) - b.gross;
  console.log(`  ${r.sale_date}: ฿${r.gross} → ฿${b.gross} (VAT ฿${r.vat} → ฿${b.vat}) ${error ? `NOT changed (${error.message})` : "put back"} · first saved ${new Date(r.created_at).toLocaleString("sv-SE", { timeZone: "Asia/Seoul" })}`);
}
console.log(`taken off again: ฿${back.toFixed(2)}`);
