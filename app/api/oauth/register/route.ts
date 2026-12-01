// An AI agent registers itself before signing in (RFC 7591, public client, no secret). Limited per address.
import { ipOf } from "@/lib/ip-limit";
import { newClientId, redirectOk } from "@/lib/oauth";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";
const CORS = { "access-control-allow-origin": "*", "cache-control": "no-store" };
const hits = new Map<string, number[]>();

export async function POST(req: Request) {
  const ip = ipOf(req);
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 1000) for (const [k, v] of hits) if (!v.some((t) => now - t < 3_600_000)) hits.delete(k);
  if (recent.length > 20) return Response.json({ error: "slow_down" }, { status: 429, headers: CORS });
  const body = (await req.json().catch(() => null)) as { redirect_uris?: unknown; client_name?: unknown } | null;
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.filter((u): u is string => typeof u === "string") : [];
  if (!uris.length || uris.length > 5 || !uris.every(redirectOk)) return Response.json({ error: "invalid_redirect_uri" }, { status: 400, headers: CORS });
  const name = (typeof body?.client_name === "string" && body.client_name.trim() ? body.client_name.trim() : "AI agent").slice(0, 80);
  const clientId = newClientId();
  const admin = supabaseAdmin();
  // Drop stale unapproved registrations older than 24 h so public calls cannot accumulate rows
  const cutoff = new Date(now - 86_400_000).toISOString();
  const { data: used } = await admin.from("bot_keys").select("client_id").not("client_id", "is", null);
  const keep = [...new Set((used ?? []).map((r) => r.client_id as string).filter((id) => /^mcp_[A-Za-z0-9]{24}$/.test(id)))];
  const stale = admin.from("oauth_clients").delete().lt("created_at", cutoff);
  await (keep.length ? stale.not("client_id", "in", `(${keep.join(",")})`) : stale);
  const { error } = await admin.from("oauth_clients").insert({ client_id: clientId, name, redirect_uris: uris });
  if (error) return Response.json({ error: "server_error" }, { status: 500, headers: CORS });
  return Response.json(
    { client_id: clientId, client_id_issued_at: Math.floor(now / 1000), client_name: name, redirect_uris: uris, token_endpoint_auth_method: "none", grant_types: ["authorization_code"], response_types: ["code"] },
    { status: 201, headers: CORS },
  );
}
export function OPTIONS() {
  return new Response(null, { status: 204, headers: { ...CORS, "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "*" } });
}
