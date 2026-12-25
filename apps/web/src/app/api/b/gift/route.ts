import { z } from "zod";
import { rateLimit } from "@/lib/observe";
import { ApiError, body, handler } from "@/lib/api";
import { createBabyCheckout } from "@/lib/baby/checkout";
import { buyerGifts, giftForOrder } from "@/lib/baby/gifts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const name = z.string().trim().min(1, "Add a name").max(40);
const Gift = z.object({
  pack: z.enum(["baby_6", "baby_10", "baby_15"]),
  toName: name, fromName: name,
  message: z.string().trim().max(200).optional(),
});

/** Start paying for a shoot as a gift. */
export const POST = handler(async (req, ctx) => {
  const g = await body(req, Gift);
  if (!(await rateLimit(`baby-pay:${ctx.orgId}`, 40, 3600))) throw new ApiError(429, "That's a lot in one hour. Please try again a little later.");
  return createBabyCheckout(ctx, g.pack, { toName: g.toName, fromName: g.fromName, message: g.message });
});

/** The buyer's gifts, or one gift by its order (right after paying). */
export const GET = handler(async (req, ctx) => {
  const order = new URL(req.url).searchParams.get("order");
  if (order) return giftForOrder(ctx.orgId, order);
  return { gifts: await buyerGifts(ctx.orgId) };
});
