"use client";

// Several closing reports at once (owner, 2026-10-09): every photo is read, each gives one or more lines (a day and a
// channel), and they are checked together here — date, channel, sales and VAT editable — then saved in one go.
// Several reports of one day (breakfast · lunch · dinner) add up; one read twice is caught (lib/sales-slips).

import { Check, CircleHelp, FileText, Loader2, Minus, TriangleAlert, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { BranchPicker } from "@/components/invoice/BranchPicker";
import { useScreenDate } from "@/components/ScreenDate";
import { MoneyInput } from "@/components/invoice/fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DateInput } from "@/components/ui/date-input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { baht, fromSatang, toSatang } from "@/lib/money";
import { isMonthLocked } from "@/lib/month-lock-store";
import { CHANNELS, type Channel, type Sale, saleVatOk, vatInsideSales } from "@/lib/sales";
import type { DateNote } from "@/lib/sales-dates";
import { type Tender, tenderGross } from "@/lib/sales-tenders";
import { rememberTenders } from "@/lib/sales-tenders-store";
import { saveSale } from "@/lib/sales-store";
import { sameDay, slipElsewhere, type SlipPlan, slipPlan } from "@/lib/sales-slips";
import { cn } from "@/lib/utils";
import { useChannelLabel } from "./channel-name";
import type { SaleDraft } from "./SaleSheet";

export type ReadPhoto = {
  name: string;
  /** The prepared picture (stored with each of its lines) */
  file: File | null;
  preview: string | null;
  /** What was read, or why not */
  lines: ReadLine[];
  error?: string;
};

/** One read line; a report that splits revenue from non-revenue also carries its lines to switch (lib/sales-tenders) */
export type ReadLine = SaleDraft & { unclear: string[]; revenue?: number; tenders?: Tender[]; dateNote?: DateNote; readDate?: string };

type Row = ReadLine & { key: string; photo: number; on: boolean; switched?: string[] };

export function SalesReview({ photos, branchId, existing, onClose }: { photos: ReadPhoto[]; branchId: string; existing: Sale[]; onClose: () => void }) {
  const t = useTranslations();
  const chName = useChannelLabel();
  const sd = useScreenDate();
  const [branch, setBranch] = useState(branchId);
  const [rows, setRows] = useState<Row[]>(() => photos.flatMap((p, i) => p.lines.map((l, j) => ({ ...l, key: `${i}-${j}`, photo: i, on: true }))));
  const [busy, setBusy] = useState(false);
  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // A non-revenue payment line switched into or out of the sales: the sales and the VAT inside follow, and the choice
  // is remembered for the next report when the lines are saved
  const flip = (key: string, i: number) =>
    setRows((rs) =>
      rs.map((r) => {
        if (r.key !== key || !r.tenders) return r;
        const tenders = r.tenders.map((x, j) => (j === i ? { ...x, counted: !x.counted, sure: true } : x));
        const gross = tenderGross(r.revenue ?? 0, tenders);
        return { ...r, tenders, gross, vat: vatInsideSales(gross, r.exempt), unclear: tenders.every((x) => x.sure) ? r.unclear.filter((u) => u !== "gross") : r.unclear, switched: [...new Set([...(r.switched ?? []), tenders[i].name])] };
      }),
    );
  const asLine = (r: Row, id: string): Sale => ({ ...r, id, branchId: branch, photoPath: null, source: "photo" });
  // Each picked line in order, next to what is already in and the lines before it: add / same / replace
  const plans = useMemo(() => {
    const known: Sale[] = existing.filter((x) => (x.branchId || "") === (branch || ""));
    const out = new Map<string, SlipPlan & { twin?: boolean; elsewhere?: Sale }>();
    for (const r of rows) {
      if (!r.on) continue;
      const line = asLine(r, `new-${r.key}`);
      const plan = slipPlan(sameDay(known, line), line);
      // The same report twice in this batch
      if (plan.mode === "same" && plan.target.id.startsWith("new-")) {
        out.set(r.key, { ...plan, twin: true });
        continue;
      }
      // Already in on another day (the date read with day and month swapped, or the same receipt numbers)
      const other = plan.mode === "same" ? null : slipElsewhere(known, line);
      if (other) {
        out.set(r.key, { ...plan, elsewhere: other });
        continue;
      }
      out.set(r.key, plan);
      if (plan.mode === "same" || plan.mode === "replace") known.splice(known.indexOf(plan.target), 1, line);
      else known.push(line);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asLine reads branch
  }, [rows, existing, branch]);
  const picked = rows.filter((r) => r.on);
  // A missing date or the same report twice blocks saving; VAT off by more than ฿1 is only shown
  const bad = picked.filter((r) => !r.date || plans.get(r.key)?.twin || plans.get(r.key)?.elsewhere);
  const total = fromSatang(picked.reduce((a, r) => a + toSatang(r.gross), 0));

  const save = async () => {
    setBusy(true);
    let saved = 0;
    let locked = 0;
    let failed = 0;
    const choices: { name: string; counted: boolean }[] = [];
    for (const r of picked) {
      const plan = plans.get(r.key);
      const old = plan && (plan.mode === "same" || plan.mode === "replace") && !plan.target.id.startsWith("new-") ? plan.target : null;
      const draft: SaleDraft = { branchId: branch, date: r.date, channel: r.channel, docFrom: r.docFrom, docTo: r.docTo, bills: r.bills, gross: r.gross, vat: r.vat, exempt: r.exempt, note: r.note, source: "photo" };
      try {
        await saveSale({ ...draft, id: old?.id }, photos[r.photo].file);
        saved++;
        for (const x of r.tenders ?? []) if (r.switched?.includes(x.name)) choices.push({ name: x.name, counted: x.counted });
        setRows((rs) => rs.filter((x) => x.key !== r.key));
      } catch (e) {
        if (isMonthLocked(e)) locked++;
        else failed++;
      }
    }
    void rememberTenders(choices);
    setBusy(false);
    if (saved) toast.success(t("sales.batch.saved", { count: saved }));
    if (locked) toast.error(t("sales.batch.locked", { count: locked }));
    if (failed) toast.error(t("sales.batch.failed", { count: failed }));
    if (!locked && !failed) onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto rounded-3xl sm:max-w-3xl" data-lenis-prevent>
        <DialogHeader>
          <DialogTitle>{t("sales.batch.title", { count: rows.length })}</DialogTitle>
          <DialogDescription>{t("sales.batch.hint")}</DialogDescription>
        </DialogHeader>

        <BranchPicker value={branch} onChange={setBranch} />

        <div className="grid gap-4">
          {photos.map((p, i) => {
            const mine = rows.filter((r) => r.photo === i);
            if (!mine.length && !p.error) return null;
            return (
              <section key={i} className="grid gap-2 rounded-2xl bg-muted/40 p-3 sm:grid-cols-[5rem_minmax(0,1fr)] sm:gap-3">
                <div className="flex items-center gap-2 sm:grid sm:content-start">
                  <span className="grid size-14 flex-none place-items-center overflow-hidden rounded-xl bg-muted sm:size-20">
                    {p.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element -- object URL of the picked photo
                      <img src={p.preview} alt="" className="size-full object-cover" />
                    ) : (
                      <FileText className="size-6 text-muted-foreground" aria-hidden />
                    )}
                  </span>
                  <span className="truncate text-xs text-muted-foreground sm:hidden">{p.name}</span>
                </div>
                {p.error ? (
                  <p className="flex items-center gap-2 self-center text-sm text-bad">
                    <X className="size-4 flex-none" aria-hidden />
                    {p.error}
                  </p>
                ) : (
                  <ul className="grid gap-2">
                    {mine.map((r) => {
                      const un = new Set(r.unclear);
                      const plan = r.on ? plans.get(r.key) : undefined;
                      const dup = !!plan?.twin;
                      const elsewhere = plan?.elsewhere;
                      return (
                        <li key={r.key} className={cn("grid gap-2 rounded-xl bg-card p-3 ring-1 ring-border", !r.on && "opacity-50")}>
                          <div className="grid grid-cols-[auto_minmax(0,1.25fr)_minmax(0,1fr)] items-center gap-2">
                            <Checkbox checked={r.on} onCheckedChange={(v) => set(r.key, { on: v === true })} aria-label={t("sales.batch.include")} className="size-5 rounded-md" />
                            <DateInput
                              value={r.date}
                              onChange={(e) => set(r.key, { date: e.target.value })}
                              className={cn("h-10", un.has("date") && "ring-2 ring-warn")}
                              aria-label={t("sales.date")}
                            />
                            <select
                              value={r.channel}
                              onChange={(e) => set(r.key, { channel: e.target.value as Channel })}
                              className="h-10 w-full min-w-0 rounded-[10px] border bg-card px-2.5 text-sm"
                              aria-label={t("sales.channel")}
                            >
                              {CHANNELS.map((c) => (
                                <option key={c} value={c}>
                                  {chName(c)}
                                </option>
                              ))}
                            </select>
                          </div>
                          {plan && plan.mode !== "new" && !dup && !elsewhere && (
                            <span className="w-fit rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                              {plan.mode === "add" ? t("sales.batch.adds", { n: plan.count, total: baht(plan.total) }) : plan.mode === "same" ? t("sales.batch.same") : t("sales.batch.replaces")}
                            </span>
                          )}
                          <div className="grid grid-cols-2 gap-2">
                            <label className="grid gap-1">
                              <span className="text-xs text-muted-foreground">{t("sales.gross")}</span>
                              <MoneyInput className={cn("h-10 text-[15px] font-semibold", un.has("gross") && "ring-2 ring-warn")} value={r.gross} onChange={(v) => set(r.key, { gross: Number(v) || 0 })} />
                            </label>
                            <label className="grid gap-1">
                              <span className="text-xs text-muted-foreground">{t("sales.vat")}</span>
                              <MoneyInput className={cn("h-10", un.has("vat") && "ring-2 ring-warn")} value={r.vat} onChange={(v) => set(r.key, { vat: Number(v) || 0 })} />
                            </label>
                          </div>
                          {r.dateNote && (
                            <p className={cn("flex items-start gap-1.5 text-xs font-medium", r.dateNote === "today" ? "text-muted-foreground" : "text-warn")}>
                              <TriangleAlert className="mt-0.5 size-3.5 flex-none" aria-hidden />
                              {t(`sales.dateNote.${r.dateNote}`, { read: sd(r.readDate ?? ""), date: sd(r.date) })}
                            </p>
                          )}
                          {!!r.tenders?.length && (
                            <div className="grid gap-1.5 rounded-xl bg-muted/50 p-2.5">
                              <p className="text-xs leading-snug text-muted-foreground">{t("sales.tenders.title")}</p>
                              <div className="flex flex-wrap gap-1.5">
                                {r.tenders.map((x, i) => (
                                  <button
                                    key={`${x.name}-${i}`}
                                    type="button"
                                    onClick={() => flip(r.key, i)}
                                    aria-pressed={x.counted}
                                    title={x.counted ? t("sales.tenders.in") : t("sales.tenders.out")}
                                    className={cn(
                                      "press inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-left text-xs font-medium ring-1",
                                      x.counted ? "bg-brand-soft text-brand ring-brand/30" : "bg-card text-muted-foreground ring-border",
                                      !x.sure && "ring-2 ring-warn",
                                    )}
                                  >
                                    {!x.sure ? <CircleHelp className="size-3.5 flex-none text-warn" aria-hidden /> : x.counted ? <Check className="size-3.5 flex-none" strokeWidth={3} aria-hidden /> : <Minus className="size-3.5 flex-none" aria-hidden />}
                                    <span className={cn("break-words", !x.counted && x.sure && "line-through decoration-muted-foreground/50")}>{x.name}</span>
                                    <span className="tabular-nums">{baht(x.amount)}</span>
                                  </button>
                                ))}
                              </div>
                              <p className="text-xs leading-snug text-muted-foreground tabular-nums">
                                {t("sales.tenders.sum", {
                                  revenue: baht(r.revenue ?? 0),
                                  added: baht(fromSatang(r.tenders.reduce((a, x) => (x.counted ? a + toSatang(x.amount) : a), 0))),
                                  left: baht(fromSatang(r.tenders.reduce((a, x) => (x.counted ? a : a + toSatang(x.amount)), 0))),
                                })}
                              </p>
                              {r.tenders.some((x) => !x.sure) && <p className="text-xs font-medium text-warn">{t("sales.tenders.unsure")}</p>}
                            </div>
                          )}
                          {(dup || elsewhere || r.unclear.length > 0 || !saleVatOk(r)) && (
                            <p className={cn("flex items-start gap-1.5 text-xs", dup || elsewhere || !saleVatOk(r) ? "text-bad" : "text-warn")}>
                              <TriangleAlert className="mt-0.5 size-3.5 flex-none" aria-hidden />
                              {dup ? t("sales.batch.twice") : elsewhere ? t("sales.elsewhere", { date: elsewhere.date }) : !saleVatOk(r) ? t("sales.batch.vatOff") : t("sales.batch.check")}
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>

        <div className="sticky bottom-0 -mx-6 -mb-6 flex flex-wrap items-center gap-3 border-t bg-card/95 px-6 py-3 backdrop-blur">
          <span className="text-sm">
            {t("sales.batch.picked", { count: picked.length })} · <b className="tabular-nums">{baht(total)}</b>
          </span>
          <span className="ml-auto flex gap-2">
            <Button type="button" variant="ghost" className="rounded-full" disabled={busy} onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="button" className="rounded-full" disabled={busy || !picked.length || bad.length > 0} onClick={() => void save()}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
              {t("sales.batch.save", { count: picked.length })}
            </Button>
          </span>
        </div>
      </DialogContent>
    </Dialog>
  );
}
