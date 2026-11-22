"use client";

// Sales in Supabase (public.sales): one line per day and channel. Everyone who is a member reads and adds;
// only admins delete; closed months are frozen by the database. Closing-report photos go to the "documents"
// bucket under sales/.

import { useEffect, useSyncExternalStore } from "react";
import { lockedMonths } from "./month-lock-store";
import type { ImportDay } from "./pos-import";
import { CHANNELS, type Channel, type Sale } from "./sales";
import { supabaseBrowser } from "./supabase/client";
import { ALL } from "./branches";
import { subscribeBranch, branchNow } from "./branch-store";
import { allRows } from "./fetch-all";
import { cacheGet, cacheSet } from "./idb-cache";

interface SaleRow {
  id: string;
  branch_id: string | null;
  sale_date: string;
  channel: string;
  doc_from: string;
  doc_to: string;
  bills: number;
  gross: number | string;
  vat: number | string;
  exempt: number | string;
  note: string;
  photo_path: string | null;
  source: Sale["source"];
}

const toSale = (r: SaleRow): Sale => ({
  id: r.id,
  branchId: r.branch_id ?? "",
  date: r.sale_date,
  channel: (CHANNELS as readonly string[]).includes(r.channel) ? (r.channel as Channel) : "other",
  docFrom: r.doc_from ?? "",
  docTo: r.doc_to ?? "",
  bills: Number(r.bills) || 0,
  gross: Number(r.gross) || 0,
  vat: Number(r.vat) || 0,
  exempt: Number(r.exempt) || 0,
  note: r.note ?? "",
  photoPath: r.photo_path,
  source: r.source,
  part: Number((r as { part?: number }).part) || 1,
});

let sales: Sale[] = [];
let loaded = false;
let started = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Only the columns the screens use (not who / when it was typed) */
const COLUMNS = "id, branch_id, sale_date, channel, doc_from, doc_to, bills, gross, vat, exempt, note, photo_path, source, part";
const CACHE = (user: string) => `sales:v1:${user}`;

/**
 * Speed (owner 2026-11-19, "최적화"): the sales of the last visit are kept on this device (lib/idb-cache, like the
 * ledger) and shown at once, then the fresh list replaces them a moment later. Cleared on sign-out with the rest.
 */
async function reload() {
  const supabase = supabaseBrowser();
  const user = (await supabase.auth.getSession()).data.session?.user.id ?? null;
  if (!loaded && user) {
    const kept = await cacheGet<SaleRow[]>(CACHE(user));
    if (kept?.length && !loaded) {
      sales = kept.map(toSale);
      loaded = true;
      emit();
    }
  }
  const { data, error } = await allRows<SaleRow>(() => supabase.from("sales").select(COLUMNS).order("sale_date", { ascending: false }));
  if (error) throw error;
  sales = (data as SaleRow[]).map(toSale);
  loaded = true;
  emit();
  if (user) void cacheSet(CACHE(user), data);
}

// The branch the person works in: only that branch's days (cached per list and choice, so React sees a stable value)
let viewKey: { sales: Sale[]; branch: string } | null = null;
let view: Sale[] = [];
function forBranch(): Sale[] {
  const branch = branchNow();
  if (viewKey?.sales !== sales || viewKey.branch !== branch) {
    viewKey = { sales, branch };
    view = branch === ALL ? sales : sales.filter((s) => s.branchId === branch);
  }
  return view;
}

/** Sales of the branch the person works in; `all: true` = every branch (the dashboard's comparison) */
export function useSales(opts: { all?: boolean } = {}): { sales: Sale[]; loaded: boolean } {
  const snap = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      const off = subscribeBranch(l);
      return () => {
        listeners.delete(l);
        off();
      };
    },
    () => (opts.all ? sales : forBranch()),
    () => sales,
  );
  useEffect(() => {
    if (started) return;
    started = true;
    void reload().catch(() => (started = false));
  }, []);
  return { sales: snap, loaded };
}

/**
 * Save one closing report (one line). With an id it changes that line; without one it is a new slip of its day —
 * the database numbers it (part) and the day becomes the sum of its slips. Whether a new reading adds a slip or
 * replaces a line is decided before (lib/sales-slips slipPlan). Returns the id.
 */
export async function saveSale(s: Omit<Sale, "id" | "photoPath"> & { id?: string; photoPath?: string | null }, photo?: File | null): Promise<string> {
  const sb = supabaseBrowser();
  let photoPath = s.photoPath ?? null;
  if (photo) {
    photoPath = `sales/${s.date}-${s.channel}-${Date.now()}.${photo.type === "application/pdf" ? "pdf" : "jpg"}`;
    const { error } = await sb.storage.from("documents").upload(photoPath, photo, { contentType: photo.type || "image/jpeg" });
    if (error) throw error;
  }
  const row = {
    ...(s.branchId ? { branch_id: s.branchId } : {}),
    sale_date: s.date,
    channel: s.channel,
    doc_from: s.docFrom.trim(),
    doc_to: s.docTo.trim(),
    bills: Math.max(0, Math.round(s.bills) || 0),
    gross: s.gross,
    vat: s.vat,
    exempt: s.exempt,
    note: s.note.trim(),
    photo_path: photoPath,
    source: s.source,
  };
  const q = s.id
    ? sb.from("sales").update(row).eq("id", s.id).select("id").single()
    : sb.from("sales").insert(row).select("id").single();
  const { data, error } = await q;
  if (error) throw error;
  await reload();
  return (data as { id: string }).id;
}

/**
 * Save many days at once (POS file import). Each day and channel replaces what is there; days in a closed month
 * are left out and reported back, so one closed month never blocks the rest.
 */
export async function saveSalesBulk(days: ImportDay[], branchId = ""): Promise<{ saved: number; locked: number; invalid: number }> {
  const closed = await lockedMonths();
  // The database refuses negative days (refunds only) and VAT above the sales; they are left for a person
  const valid = days.filter((d) => d.gross >= 0 && d.vat >= 0 && d.exempt >= 0 && d.vat + d.exempt <= d.gross);
  const open = valid.filter((d) => !closed.has(d.date.slice(0, 7)));
  if (open.length) {
    // A file gives whole days: the extra slips of those days go, slip 1 is overwritten
    const { error: cleared } = await supabaseBrowser().rpc("sales_clear_extra_slips", {
      p_branch: branchId || null,
      p_dates: open.map((d) => d.date),
      p_channels: open.map((d) => d.channel),
    });
    if (cleared) throw cleared;
    const rows = open.map((d) => ({
      part: 1,
      ...(branchId ? { branch_id: branchId } : {}),
      sale_date: d.date,
      channel: d.channel,
      doc_from: d.docFrom,
      doc_to: d.docTo,
      bills: Math.max(0, d.bills),
      gross: d.gross,
      vat: d.vat,
      exempt: d.exempt,
      note: "",
      source: "excel" as const,
    }));
    const { error } = await supabaseBrowser().from("sales").upsert(rows, { onConflict: "branch_id,sale_date,channel,part" });
    if (error) throw error;
  }
  await reload();
  return { saved: open.length, locked: valid.length - open.length, invalid: days.length - valid.length };
}

/** Reads the sales again (after a deleted line was put back, lib/trash-store) */
export const refreshSales = (): Promise<void> => reload();

/** Admins only (the database refuses anyone else); the line is kept in the trash table and can be put back */
export async function deleteSale(id: string) {
  const { data, error } = await supabaseBrowser().from("sales").delete().eq("id", id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("not allowed");
  await reload();
}

/** A 1-hour link to a closing-report photo */
export async function salePhotoUrl(path: string): Promise<string | null> {
  const { data } = await supabaseBrowser().storage.from("documents").createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
