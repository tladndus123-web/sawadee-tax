"use client";

// The company's words for which non-revenue payment lines are sales (company_settings.extras.salesCount / salesSkip,
// lib/sales-tenders): read by everyone, changed by admins (the database leaves anyone else's change out).

import { supabaseBrowser } from "./supabase/client";
import { type DateBasis, readDateBasis } from "./sales-dates";
import { readTenderRules, rememberTender, type TenderRules } from "./sales-tenders";

export async function loadTenderRules(): Promise<TenderRules> {
  const { data, error } = await supabaseBrowser().from("company_settings").select("extras").eq("id", 1).maybeSingle();
  if (error) throw error;
  return readTenderRules(data?.extras);
}

/** Which day a read report is saved on: the date printed on it, or the day it is uploaded (lib/sales-dates) */
export async function loadDateBasis(): Promise<DateBasis> {
  const { data } = await supabaseBrowser().from("company_settings").select("extras").eq("id", 1).maybeSingle();
  return readDateBasis(data?.extras);
}

export async function saveDateBasis(basis: DateBasis): Promise<void> {
  const db = supabaseBrowser();
  const { data, error: e1 } = await db.from("company_settings").select("extras").eq("id", 1).maybeSingle();
  if (e1) throw e1;
  const { data: out, error } = await db.from("company_settings").update({ extras: { ...((data?.extras as Record<string, unknown> | null) ?? {}), salesDate: basis } }).eq("id", 1).select("id");
  if (error) throw error;
  if (!out?.length) throw new Error("not allowed");
}

/** Writes the two lists, keeping everything else in the extras as it is */
export async function saveTenderRules(change: (now: TenderRules) => TenderRules): Promise<TenderRules> {
  const db = supabaseBrowser();
  const { data, error: e1 } = await db.from("company_settings").select("extras").eq("id", 1).maybeSingle();
  if (e1) throw e1;
  const extras = (data?.extras as Record<string, unknown> | null) ?? {};
  const now = readTenderRules(extras);
  const next = change(now);
  if (next === now) return now;
  const { error } = await db.from("company_settings").update({ extras: { ...extras, salesCount: next.count, salesSkip: next.skip } }).eq("id", 1);
  if (error) throw error;
  return next;
}

/** Remembers the lines a person switched on the review screen, for the next report (best effort: admins only) */
export async function rememberTenders(choices: readonly { name: string; counted: boolean }[]): Promise<void> {
  if (!choices.length) return;
  await saveTenderRules((now) => choices.reduce((r, c) => rememberTender(r, c.name, c.counted), now)).catch(() => {});
}
