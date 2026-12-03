// READ ONLY: what date the reader gives for saved photo files (paths as arguments), each read 3 times
import { readFileSync } from "node:fs";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split(/\r?\n/).filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"|"$/g, "")]));
process.env.ANTHROPIC_API_KEY ??= env.ANTHROPIC_API_KEY;
const { readSalesReport } = await import("../lib/extract-sales");
for (const f of process.argv.slice(2)) {
  const out = await Promise.all([1, 2, 3].map(() => readSalesReport(readFileSync(f), "image/jpeg", undefined, 1, { count: ["Homa"], skip: [] })));
  console.log(f.slice(-12), out.map((o) => (o.ok ? o.readings.map((r) => `${r.date} ฿${r.gross} [${r.unclear.join(",")}]`).join(" + ") : o.code)).join(" | "));
}
