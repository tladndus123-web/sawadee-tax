// Nightly sales-upload card (Vercel Cron, vercel.json — 22:00 Bangkok; owner 2026-11-28: "매출 업로드되면 라인으로
// 알림 … 하루 한 번 묶어서", replacing the Grok Bot 10 pm wrap-up): the sales lines saved in the last 24 hours, one card
// per branch (lib/sales-uploads), by LINE to the admins who get the company-wide reminders. Nothing on a day without uploads.

import { fullAdmins } from "@/lib/full-admin-server";
import { lineClient, lineConfig } from "@/lib/line";
import { noticeMessage } from "@/lib/line-dash";
import { appUrl } from "@/lib/line-bot";
import { profileLang } from "@/lib/line-menu";
import { allRows } from "@/lib/fetch-all";
import { uploadCards } from "@/lib/sales-uploads";
import { supabaseAdmin } from "@/lib/supabase/admin";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return new Response("unauthorized", { status: 401 });
  if (!lineConfig().channelAccessToken) return Response.json({ sent: 0, reason: "no LINE" });

  const admin = supabaseAdmin();
  const since = new Date(Date.now() - 24 * 3600_000).toISOString();
  const [{ data: lines, error }, { data: branches }, people] = await Promise.all([
    allRows<{ id: string; branch_id: string; sale_date: string; gross: number }>(() => admin.from("sales").select("id, branch_id, sale_date, gross").gte("created_at", since)),
    admin.from("branches").select("id, name"),
    fullAdmins(admin),
  ]);
  if (error) throw error;
  const name = new Map((branches ?? []).map((b) => [b.id as string, String(b.name ?? "")]));
  const cards = uploadCards(
    (lines ?? []).map((l) => ({ branch: name.get(l.branch_id) || "?", date: l.sale_date, gross: Number(l.gross) || 0 })),
    `${appUrl()}/sales`,
  );
  if (!cards.length) return Response.json({ sent: 0, uploads: 0 });

  const to = people.map((m) => m.line_user_id).filter((x): x is string => !!x);
  const client = lineClient();
  const results = await Promise.allSettled(to.map(async (id) => client.pushMessage({ to: id, messages: [noticeMessage(cards, "SALES", await profileLang(id))] })));
  const bad = results.filter((r) => r.status === "rejected");
  bad.forEach((r) => console.error("[cron] sales-upload card failed", (r as PromiseRejectedResult).reason));
  return Response.json({ sent: to.length - bad.length, failed: bad.length, uploads: lines?.length ?? 0, cards: cards.length });
}
