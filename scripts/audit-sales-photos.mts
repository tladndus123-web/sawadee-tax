// READ ONLY audit (owner 2026-11-28: "앞으로도 많이 나올 오류 검수"): every saved closing-report photo is read again with
// today's reading and compared with the saved sales. Lists differences over ฿1 by branch; changes nothing.
//   npx.cmd tsx scripts/audit-sales-photos.mts [from-date]
import { readFileSync, writeFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
const read = (f: string) => Object.fromEntries(readFileSync(f, "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
const env = read(".env.deploy");
process.env.ANTHROPIC_API_KEY ??= read(".env.local").ANTHROPIC_API_KEY;
const { readSalesReport } = await import("../lib/extract-sales");
const db = createClient(`https://${env.SUPABASE_PROJECT_REF}.supabase.co`, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const from = process.argv[2] ?? "2000-01-01";
const { data } = await db.from("sales").select("id, branch_id, sale_date, channel, gross, vat, photo_path, updated_at, created_at").not("photo_path", "is", null).gte("sale_date", from).order("sale_date");
if (!data?.length) console.log("no lines:", JSON.stringify((await db.from("sales").select("id").not("photo_path", "is", null).limit(1)).error ?? "none"), process.argv.slice(2));
const branches = new Map(((await db.from("branches").select("id, name")).data ?? []).map((b) => [b.id as string, String(b.name)]));
const byPhoto = new Map<string, NonNullable<typeof data>>();
for (const l of data ?? []) byPhoto.set(l.photo_path!, [...(byPhoto.get(l.photo_path!) ?? []), l]);
// Progress is kept, so a run cut off by the network carries on where it stopped
const PROGRESS = "scripts/audit-sales-photos-progress.json";
const kept = (() => { try { return JSON.parse(readFileSync(PROGRESS, "utf8")) as { done: string[]; rows: Record<string, unknown>[] }; } catch { return { done: [], rows: [] }; } })();
const rows: Record<string, unknown>[] = kept.rows;
const done = new Set(kept.done);
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
async function attempt<T>(job: () => Promise<T>): Promise<T | null> {
  for (let i = 0; i < 5; i++) {
    try { return await job(); } catch { await pause(4000 * (i + 1)); }
  }
  return null;
}
let n = 0, failed = 0;
for (const [path, lines] of byPhoto) {
  n++;
  if (done.has(path)) continue;
  const bytes = await attempt(async () => {
    const f = await db.storage.from("documents").download(path);
    if (!f.data) throw new Error(f.error?.message ?? "no data");
    return Buffer.from(await f.data.arrayBuffer());
  });
  if (!bytes) { failed++; continue; }
  const type = /\.pdf$/i.test(path) ? "application/pdf" : /\.png$/i.test(path) ? "image/png" : /\.webp$/i.test(path) ? "image/webp" : "image/jpeg";
  const out = await attempt(async () => {
    const o = await readSalesReport(bytes, type as never);
    if (!o.ok && o.code === "busy") throw new Error("busy");
    return o;
  });
  if (!out) { failed++; continue; }
  if (!out.ok) { rows.push({ date: lines[0].sale_date, branch: branches.get(lines[0].branch_id), problem: `not read (${out.code})` }); done.add(path); writeFileSync(PROGRESS, JSON.stringify({ done: [...done], rows })); continue; }
  for (const l of lines) {
    const r = out.readings.find((x) => x.date === l.sale_date && x.channel === l.channel) ?? (out.readings.length === 1 && lines.length === 1 ? out.readings[0] : undefined);
    const otherDate = !out.readings.some((x) => x.date === l.sale_date) ? out.readings[0]?.date : null;
    if (!r) { rows.push({ id: l.id, date: l.sale_date, branch: branches.get(l.branch_id), problem: `no matching line in the reading${otherDate ? ` (photo says ${otherDate})` : ""}` }); continue; }
    const diff = Math.round((r.gross - Number(l.gross)) * 100) / 100;
    if (Math.abs(diff) > 1) rows.push({ id: l.id, date: l.sale_date, branch: branches.get(l.branch_id), channel: l.channel, saved: Number(l.gross), read: r.gross, diff, edited: l.updated_at !== l.created_at, unclear: r.unclear });
    if (r.date && r.date !== l.sale_date) rows.push({ id: l.id, date: l.sale_date, branch: branches.get(l.branch_id), problem: `date on the photo ${r.date}` });
  }
  done.add(path);
  writeFileSync(PROGRESS, JSON.stringify({ done: [...done], rows }));
}
writeFileSync("scripts/audit-sales-photos.json", JSON.stringify(rows, null, 1));
console.log(`${n} photos read (${failed} did not open) · ${rows.length} things to look at`);
const per = new Map<string, number>();
for (const r of rows) per.set(String(r.branch), (per.get(String(r.branch)) ?? 0) + 1);
console.log("by branch:", JSON.stringify(Object.fromEntries(per)));
for (const r of rows) console.log(" ", r.date, r.branch, r.problem ?? `${r.channel}: saved ฿${r.saved} · read ฿${r.read} (${Number(r.diff) > 0 ? "+" : ""}${r.diff})${r.edited ? " · edited after saving" : ""}${(r.unclear as string[])?.length ? ` · unsure ${(r.unclear as string[]).join(",")}` : ""}`);
