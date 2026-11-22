// Deleted sales, cash-box lines and contracts (table trash, …005200_trash.sql): what one kept row shows in
// 설정 → 삭제한 기록. Pure; lib/trash-store reads and restores.

export const TRASH_KINDS = ["sales", "cash_moves", "contracts"] as const;
export type TrashKind = (typeof TRASH_KINDS)[number];

export type TrashRow = { id: number; kind: TrashKind; row: Record<string, unknown>; deletedBy: string | null; deletedAt: string };

/** What the list shows of a kept row: its day, its amount in baht, and the words that tell it apart */
export type TrashLine = {
  date: string | null;
  amount: number | null;
  /** sales: the channel key · cash: "in" / "out" / "count" · contracts: null */
  tag: string | null;
  /** cash: the memo · contracts: the title (and who it is with) · sales: the receipt numbers */
  text: string;
  hasFile: boolean;
};

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const day = (v: unknown): string | null => (/^\d{4}-\d{2}-\d{2}/.test(str(v)) ? str(v).slice(0, 10) : null);

export function trashLine(kind: TrashKind, row: Record<string, unknown>): TrashLine {
  if (kind === "sales") {
    const from = str(row.doc_from), to = str(row.doc_to);
    return { date: day(row.sale_date), amount: num(row.gross), tag: str(row.channel) || null, text: from && to && from !== to ? `${from} – ${to}` : from || to, hasFile: false };
  }
  if (kind === "cash_moves") return { date: day(row.day), amount: num(row.amount), tag: str(row.kind) || null, text: str(row.memo), hasFile: false };
  // Contracts keep their money in satang
  const satang = num(row.amount);
  return { date: day(row.end_on) ?? day(row.start_on), amount: satang === null ? null : satang / 100, tag: null, text: [str(row.title), str(row.party)].filter(Boolean).join(" · "), hasFile: !!str(row.file_path) };
}

/** Why a restore was refused, from the database's error: the month is closed, the same line is in again, or else */
export function restoreProblem(e: unknown): "locked" | "exists" | "failed" {
  const m = String((e as { message?: string } | null)?.message ?? e);
  const code = String((e as { code?: string } | null)?.code ?? "");
  if (/month_locked/.test(m)) return "locked";
  if (code === "23505" || /duplicate key/.test(m)) return "exists";
  return "failed";
}
