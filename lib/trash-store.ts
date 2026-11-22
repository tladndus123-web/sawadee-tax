"use client";

// Deleted sales, cash-box lines and contracts: the latest kept rows and putting one back (admins; the database refuses
// anyone else). See …005200_trash.sql and lib/trash.

import { refreshCash } from "./cash-store";
import { refreshSales } from "./sales-store";
import { supabaseBrowser } from "./supabase/client";
import { TRASH_KINDS, type TrashKind, type TrashRow } from "./trash";

const SHOWN = 100;

/** The latest deleted records, newest first, and the names of the people who deleted them */
export async function loadTrash(): Promise<{ rows: TrashRow[]; names: Map<string, string> }> {
  const sb = supabaseBrowser();
  const { data, error } = await sb.from("trash").select("id, kind, row, deleted_by, deleted_at").order("deleted_at", { ascending: false }).limit(SHOWN);
  if (error) throw error;
  const rows = (data ?? [])
    .filter((r) => (TRASH_KINDS as readonly string[]).includes(String(r.kind)))
    .map((r) => ({ id: Number(r.id), kind: r.kind as TrashKind, row: (r.row ?? {}) as Record<string, unknown>, deletedBy: (r.deleted_by as string | null) ?? null, deletedAt: String(r.deleted_at) }));
  const ids = [...new Set(rows.map((r) => r.deletedBy).filter((x): x is string => !!x))];
  const names = new Map<string, string>();
  if (ids.length) {
    const { data: people } = await sb.from("members").select("user_id, name").in("user_id", ids);
    for (const p of people ?? []) names.set(String(p.user_id), String(p.name ?? ""));
  }
  return { rows, names };
}

/** Puts one deleted record back as it was; the screens that list it read again */
export async function restoreTrash(r: TrashRow): Promise<void> {
  const { error } = await supabaseBrowser().rpc("restore_trash", { p_id: r.id });
  if (error) throw error;
  if (r.kind === "sales") await refreshSales();
  else if (r.kind === "cash_moves") await refreshCash();
}
