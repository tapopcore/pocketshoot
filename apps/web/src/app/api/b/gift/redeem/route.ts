import { z } from "zod";
import { body, handler } from "@/lib/api";
import { redeemGift } from "@/lib/baby/gifts";
import { ensureBabyAccount } from "@/lib/baby/service";
import { rateLimit } from "@/lib/observe";
import { ApiError } from "@/lib/api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handler(async (req, ctx) => {
  if (!(await rateLimit(`gift-redeem:${ctx.userId}`, 10, 3600))) throw new ApiError(429, "Too many tries. Please try again later.");
  const { code } = await body(req, z.object({ code: z.string().trim().min(6).max(40) }));
  await ensureBabyAccount(ctx);
  return redeemGift(ctx, code);
});
