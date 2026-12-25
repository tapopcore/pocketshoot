import { after } from "next/server";
import { z } from "zod";
import { ApiError, body, handler } from "@/lib/api";
import { BabyError, ensureBabyAccount, runShoot, startSurprise } from "@/lib/baby/service";
import { admin } from "@/lib/supabase";
import { rateLimit } from "@/lib/observe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Surprise me: one photo in a set we pick, paid with a surprise photo or one of the parent's photos. */
export const POST = handler(async (req, ctx) => {
  const p = await body(req, z.object({
    shape: z.enum(["4:5", "1:1", "9:16"]),
    refIds: z.array(z.string().uuid()).min(1).max(5),
    pay: z.enum(["surprise", "credits"]),
    avoid: z.array(z.string().max(40)).max(20).optional(),
  }));
  if (!(await rateLimit(`baby-shoot:${ctx.orgId}`, 40, 3600))) throw new ApiError(429, "That's a lot in one hour. Please try again a little later.");
  const profile = await ensureBabyAccount(ctx);
  if (!profile.consent_at) await admin().from("baby_profiles").update({ consent_at: new Date().toISOString() }).eq("organization_id", ctx.orgId);
  let r: { id: string; themeId: string } | null;
  try { r = await startSurprise(ctx, p); }
  catch (e) { if (e instanceof BabyError) throw new ApiError(e.status, e.message, e.code); throw e; }
  if (!r) throw new ApiError(402, p.pay === "surprise" ? "You have no surprise photos left." : "You need more photos for this.", "needs_payment");
  after(() => runShoot(r!.id));
  return r;
});
