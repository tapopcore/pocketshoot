import { z } from "zod";
import { rateLimit } from "@/lib/observe";
import { ApiError, body, handler } from "@/lib/api";
import { createBabyCheckout } from "@/lib/baby/checkout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handler(async (req, ctx) => {
  const p = await body(req, z.object({ pack: z.enum(["baby_1", "baby_6", "baby_10", "baby_15", "baby_surprise_1", "baby_surprise_5"]) }));
  if (!(await rateLimit(`baby-pay:${ctx.orgId}`, 40, 3600))) throw new ApiError(429, "That's a lot in one hour. Please try again a little later.");
  return createBabyCheckout(ctx, p.pack);
});
