import { json, publicHandler } from "@/lib/api";
import { publicGift } from "@/lib/baby/gifts";
import { rateLimit } from "@/lib/observe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The gift page reads who it's for and from, so the parent sees a proper card before signing in. */
export const GET = publicHandler<{ code: string }>(async (req, { code }) => {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "0";
  if (!(await rateLimit(`gift-view:${ip}`, 60, 3600))) return json({ error: "Too many tries. Please try again later." }, 429);
  return publicGift(code);
});
