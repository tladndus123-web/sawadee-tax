// READ ONLY: the YUNA SR reports saved after the 31 checked ones (and one the audit read differently), read with
// today's rules — what is counted, what is left out, against the saved sales.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const read = (f: string) => Object.fromEntries(readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const env = read(".env.deploy");
process.env.ANTHROPIC_API_KEY ??= read(".env.local").ANTHROPIC_API_KEY;
const { readSalesReport } = await import("../lib/extract-sales");
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const { data } = await db.from("sales").select("id, sale_date, gross, vat, photo_path, created_at, updated_at, branches(name)").not("photo_path", "is", null).or("created_at.gte.2026-11-28T00:00:00Z,sale_date.eq.2026-11-13,sale_date.eq.2026-11-06").order("sale_date");
for (const r of data ?? []) {
  if ((r.branches as { name?: string } | null)?.name !== "YUNA SR") continue;
  let f = await db.storage.from("documents").download(r.photo_path!);
  for (let i = 0; i < 4 && !f.data; i++) { await new Promise((ok) => setTimeout(ok, 3000)); f = await db.storage.from("documents").download(r.photo_path!); }
  if (!f.data) { console.log(r.sale_date, "photo did not open"); continue; }
  const out = await readSalesReport(Buffer.from(await f.data.arrayBuffer()), "image/jpeg", undefined, 1, { count: ["Homa"], skip: [] });
  if (!out.ok) { console.log(r.sale_date, "not read", out.code); continue; }
  for (const y of out.readings) {
    const ok = Math.abs(y.gross - Number(r.gross)) < 0.02;
    console.log(`${r.sale_date} ${r.id.slice(0, 8)} saved ฿${r.gross}${r.updated_at !== r.created_at ? " (edited)" : ""} · read ฿${y.gross} ${ok ? "✓" : "✗"} · revenue ${y.revenue ?? "-"} · ${(y.tenders ?? []).map((t) => `${t.counted ? "IN" : "out"}${t.sure ? "" : "?"} ${t.name} ${t.amount}`).join(" | ")}${y.unclear.length ? " · marked " + y.unclear.join(",") : ""}`);
  }
}
