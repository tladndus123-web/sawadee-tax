// The nightly sales-upload card (owner 2026-11-28: "매출 업로드되면 라인으로 알림 … 하루 한 번 묶어서", in place of the
// Grok Bot 10 pm wrap-up): the sales lines saved in the last 24 hours, one card per branch — each sales day with its
// number of reports and its sales (VAT included, as the reports print it), and the branch's total. Pure; four languages.

import { four } from "./line-lang";
import { bahtWhole } from "./money";

export type Upload = { branch: string; date: string; gross: number };

/** At most this many sales days on one card; the rest are counted in one line */
export const DAYS_SHOWN = 10;

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** One four-language text per branch (most uploads first), nothing when nothing was uploaded */
export function uploadCards(lines: readonly Upload[], salesUrl: string): string[] {
  const byBranch = new Map<string, Upload[]>();
  for (const l of lines) byBranch.set(l.branch, [...(byBranch.get(l.branch) ?? []), l]);
  return [...byBranch.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([branch, mine]) => {
      const days = new Map<string, { n: number; gross: number }>();
      for (const l of mine) {
        const d = days.get(l.date) ?? { n: 0, gross: 0 };
        days.set(l.date, { n: d.n + 1, gross: Math.round((d.gross + l.gross) * 100) / 100 });
      }
      const sorted = [...days.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const total = mine.reduce((a, l) => a + l.gross, 0);
      const more = sorted.length - DAYS_SHOWN;
      const rows = (word: (n: number) => string, rest: string) => [
        ...sorted.slice(0, DAYS_SHOWN).map(([d, x]) => `${dm(d)} · ${word(x.n)}: ${bahtWhole(x.gross)}`),
        ...(more > 0 ? [rest.replace("{n}", String(more))] : []),
      ];
      return four(
        [`${branch} · อัปโหลดยอดขายวันนี้`, `${mine.length} ใบ · รวม ${bahtWhole(total)} (รวม VAT)`, ...rows((n) => `${n} ใบ`, "และอีก {n} วัน"), salesUrl].join("\n"),
        [`${branch}・今日の売上アップロード`, `${mine.length}枚・合計 ${bahtWhole(total)}（税込）`, ...rows((n) => `${n}枚`, "ほか{n}日"), salesUrl].join("\n"),
        [`${branch} · 오늘 올라온 매출`, `${mine.length}장 · 합계 ${bahtWhole(total)} (VAT 포함)`, ...rows((n) => `${n}장`, "외 {n}일"), salesUrl].join("\n"),
        [`${branch} · Sales uploaded today`, `${mine.length} ${mine.length === 1 ? "report" : "reports"} · ${bahtWhole(total)} (VAT incl.)`, ...rows((n) => `${n} ${n === 1 ? "report" : "reports"}`, "and {n} more days"), salesUrl].join("\n"),
      );
    });
}

/**
 * The Grok Bot nightly wrap-up the owner turned off (2026-11-28: "매일 저녁 열시에 오는 거 꺼"): its card title in any
 * language ("오늘 정리", "今日のまとめ", "สรุปวันนี้", "Today"), or any agent card between 21:00 and 23:59 Bangkok —
 * the sales-upload card above goes out at 22:00 instead.
 */
export function nightlyWrapUp(title: unknown, now: Date): boolean {
  const t = String(title ?? "").trim();
  if (/^(오늘\s*정리|今日のまとめ|สรุปวันนี้|today(['’]s)?(\s+(wrap-?up|summary))?)$/i.test(t)) return true;
  const hour = (now.getUTCHours() + 7) % 24;
  return hour >= 21;
}
