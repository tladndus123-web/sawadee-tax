"use client";

// 매출 리포트의 비매출 결제 (customer feedback 2026-11-29: "Welfare와 Marketing은 매출에 계상되지 않도록 설정 변경"): a POS
// that splits revenue from non-revenue lists hotel credit and coupons (sales) beside staff welfare and marketing (not
// sales). The company's words say which names count and which never do (company_settings.extras, lib/sales-tenders);
// the built-in words cover the usual names. Admins only — staff see no row.

import { Loader2, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useFoldStatus } from "@/components/settings/SettingsFold";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMe } from "@/lib/role-store";
import { classifyTender, type TenderRules } from "@/lib/sales-tenders";
import type { DateBasis } from "@/lib/sales-dates";
import { loadDateBasis, loadTenderRules, saveDateBasis, saveTenderRules } from "@/lib/sales-tenders-store";

export function TenderCard() {
  const t = useTranslations("tenderSet");
  const me = useMe();
  const admin = me.role === "admin";
  const [rules, setRules] = useState<TenderRules | null>(null);
  const [word, setWord] = useState("");
  const [basis, setBasis] = useState<DateBasis>("report");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!admin) return;
    void loadTenderRules().then(setRules).catch(() => setRules({ count: [], skip: [] }));
    void loadDateBasis().then(setBasis).catch(() => {});
  }, [admin]);
  useFoldStatus(rules && rules.count.length + rules.skip.length ? t("count", { count: rules.count.length + rules.skip.length }) : null);
  if (!admin) return null;

  const change = async (next: (now: TenderRules) => TenderRules) => {
    setBusy(true);
    try {
      setRules(await saveTenderRules(next));
      toast.success(t("saved"));
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  };
  const pickBasis = async (b: DateBasis) => {
    if (b === basis) return;
    setBusy(true);
    try {
      await saveDateBasis(b);
      setBasis(b);
      toast.success(t("saved"));
    } catch {
      toast.error(t("failed"));
    } finally {
      setBusy(false);
    }
  };
  const clean = word.replace(/\s+/g, " ").trim();
  const add = (list: "count" | "skip") => {
    if (clean.length < 2) return;
    const other = list === "count" ? "skip" : "count";
    const same = (w: string) => w.toLowerCase() === clean.toLowerCase();
    setWord("");
    void change((now) => ({ ...now, [list]: [...now[list].filter((w) => !same(w)), clean], [other]: now[other].filter((w) => !same(w)) }) as TenderRules);
  };
  const drop = (list: "count" | "skip", w: string) => void change((now) => ({ ...now, [list]: now[list].filter((x) => x !== w) }));
  // What the built-in words say about the name being typed, as a hint
  const hint = clean.length >= 2 ? classifyTender(clean, rules ?? undefined) : null;

  const chips = (list: "count" | "skip") => (
    <div className="grid gap-1.5">
      <p className="text-[13px] font-semibold">{t(list === "count" ? "countTitle" : "skipTitle")}</p>
      {rules && rules[list].length ? (
        <ul className="flex flex-wrap gap-1.5">
          {rules[list].map((w) => (
            <li key={w} className={`inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-[13px] font-medium ring-1 ${list === "count" ? "bg-brand-soft text-brand ring-brand/30" : "bg-muted text-muted-foreground ring-border"}`}>
              <span className="break-words">{w}</span>
              <button type="button" disabled={busy} onClick={() => drop(list, w)} aria-label={t("remove", { name: w })} className="press grid size-7 place-items-center rounded-full hover:bg-foreground/10">
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[13px] text-muted-foreground">{t("none")}</p>
      )}
    </div>
  );

  return (
    <div className="grid gap-4">
      <p className="text-sm leading-relaxed text-muted-foreground">{t("sub")}</p>
      {rules === null ? (
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={t("loading")} />
      ) : (
        <>
          <div className="grid gap-2 rounded-2xl bg-muted/50 p-3.5">
            <p className="text-[13px] font-semibold">{t("dateTitle")}</p>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={t("dateTitle")}>
              {(["report", "today"] as const).map((b) => (
                <button
                  key={b}
                  type="button"
                  role="radio"
                  aria-checked={basis === b}
                  disabled={busy}
                  onClick={() => void pickBasis(b)}
                  className={`press grid gap-0.5 rounded-xl p-3 text-left ring-1 ${basis === b ? "bg-brand-soft text-brand ring-brand/40" : "bg-card ring-border"}`}
                >
                  <span className="text-[14px] font-semibold">{t(b === "report" ? "dateReport" : "dateToday")}</span>
                  <span className="text-xs leading-snug text-muted-foreground">{t(b === "report" ? "dateReportHint" : "dateTodayHint")}</span>
                </button>
              ))}
            </div>
          </div>
          <p className="text-[13px] font-semibold">{t("wordsTitle")}</p>
          {chips("count")}
          {chips("skip")}
          <div className="grid gap-2 rounded-2xl bg-muted/50 p-3.5">
            <label htmlFor="tender-word" className="text-[13px] font-semibold">
              {t("addTitle")}
            </label>
            <Input id="tender-word" value={word} maxLength={60} onChange={(e) => setWord(e.target.value)} placeholder={t("placeholder")} className="h-11" />
            {hint && <p className="text-xs text-muted-foreground">{hint.sure ? t(hint.counted ? "nowCounted" : "nowSkipped") : t("nowUnknown")}</p>}
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={busy || clean.length < 2} onClick={() => add("count")}>
                <Plus aria-hidden />
                {t("addCount")}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={busy || clean.length < 2} onClick={() => add("skip")}>
                <Plus aria-hidden />
                {t("addSkip")}
              </Button>
            </div>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">{t("builtIn")}</p>
        </>
      )}
    </div>
  );
}
