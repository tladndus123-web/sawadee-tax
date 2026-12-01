// The signed-in owner making this request (or null): an active admin with owner = true (…003200_owners.sql)

import { appUrl } from "./app-url";
import { endIfExpired } from "./auth/session-guard";
import { supabaseServer } from "./supabase/server";

export async function ownerOf(): Promise<{ id: string } | null> {
  const supabase = await supabaseServer();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user || (await endIfExpired(supabase))) return null;
  const { data: me } = await supabase.from("members").select("role, owner, disabled_at").eq("user_id", user.id).maybeSingle();
  return me?.role === "admin" && me.owner && !me.disabled_at ? { id: user.id } : null;
}

/** This site's verified address (never trusts an unvalidated X-Forwarded-Host from the caller) */
export function originOf(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, "");
  if (configured) return configured;
  const u = new URL(req.url);
  if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return u.origin;
  return appUrl();
}
