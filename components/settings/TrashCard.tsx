"use client";

// 삭제한 기록 (owner 2026-11-22): sales lines, cash-box lines and contracts that were deleted, with who and when, and a
// button that puts one back as it was (table trash, lib/trash-store). Admins only — staff see no row at all.

import { Banknote, FileSignature, Loader2, Paperclip, RotateCcw, TrendingUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { useScreenDate } from "@/components/ScreenDate";
import { useFoldStatus } from "@/components/settings/SettingsFold";
import { Button } from "@/components/ui/button";
import { baht } from "@/lib/money";
import { useMe } from "@/lib/role-store";
import { restoreProblem, type TrashRow, trashLine } from "@/lib/trash";
import { loadTrash, restoreTrash } from "@/lib/trash-store";

const ICON = { sales: TrendingUp, cash_moves: Banknote, contracts: FileSignature } as const;
const CHANNELS = ["store", "grab", "lineman", "foodpanda", "shopee", "robinhood", "other"] as const;
const CASH = ["in", "out", "count"] as const;

export function TrashCard() {
  const t = useTranslations("kept");
  const tc = useTranslations("sales.ch");
  const me = useMe();
  const sd = useScreenDate();
  const admin = me.role === "admin";
  const [rows, setRows] = useState<TrashRow[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const read = useCallback(async () => {
    try {
      const got = await loadTrash();
      setRows(got.rows);
      setNames(got.names);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    if (admin) void read();
  }, [admin, read]);
  useFoldStatus(rows?.length ? t("count", { count: rows.length }) : null);

  if (!admin) return null;
  const back = async (r: TrashRow) => {
    setBusy(r.id);
    try {
      await restoreTrash(r);
      toast.success(t("restored"));
      await read();
    } catch (e) {
      toast.error(t(restoreProblem(e)));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">{t("sub")}</p>
      {failed ? (
        <p className="text-sm text-bad">{t("failed")}</p>
      ) : rows === null ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />
      ) : rows.length === 0 ? (
        <p className="rounded-2xl bg-muted/50 p-4 text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ul className="grid gap-2">
          {rows.map((r) => {
            const line = trashLine(r.kind, r.row);
            const Icon = ICON[r.kind];
            const ch = CHANNELS.find((c) => c === line.tag), cash = CASH.find((c) => c === line.tag);
            const tag = r.kind === "sales" ? (ch ? tc(ch) : (line.tag ?? "")) : r.kind === "cash_moves" && cash ? t(`cash.${cash}`) : "";
            const who = r.deletedBy ? names.get(r.deletedBy) || t("someone") : t("byLine");
            return (
              <li key={r.id} className="flex items-center gap-3 rounded-2xl bg-muted/50 p-3.5">
                <span className="grid size-10 flex-none place-items-center rounded-xl bg-brand-soft text-brand">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold">
                    <span>{[t(`kind.${r.kind}`), tag].filter(Boolean).join(" · ")}</span>
                    {line.amount !== null && <span className="tabular-nums">{baht(line.amount)}</span>}
                  </span>
                  {(line.date || line.text) && (
                    <span className="text-[13px] leading-snug break-words text-foreground/80">
                      {[line.date ? sd(line.date) : "", line.text].filter(Boolean).join(" · ")}
                      {line.hasFile && <Paperclip className="ml-1 inline size-3.5 align-[-2px] text-muted-foreground" aria-label={t("withFile")} />}
                    </span>
                  )}
                  <span className="text-xs leading-snug text-muted-foreground">{t("by", { name: who, date: sd(r.deletedAt.slice(0, 10)) })}</span>
                </span>
                <Button type="button" variant="outline" size="sm" className="flex-none" disabled={busy !== null} onClick={() => void back(r)}>
                  {busy === r.id ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}
                  {t("restore")}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
