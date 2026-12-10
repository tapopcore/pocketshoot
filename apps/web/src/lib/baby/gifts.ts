import "server-only";
import { randomInt } from "node:crypto";
import { admin } from "@/lib/supabase";
import { ApiError } from "@/lib/api";
import { grantPaidCredits } from "@/lib/credits";
import { track } from "@/lib/observe";
import type { AuthContext } from "@/lib/auth";

export interface GiftInput { fromName: string; toName: string; message?: string }

/** A gift link stays claimable for a year from payment. */
const GIFT_MONTHS = 12;
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function newGiftCode() {
  let c = "";
  for (let i = 0; i < 10; i++) c += ALPHABET[randomInt(ALPHABET.length)];
  return c;
}
export const cleanCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16);

/** Called once a gift's order is paid: the gift becomes claimable and the buyer gets no photos themselves. */
export async function activateGift(orderId: string): Promise<boolean> {
  const db = admin();
  const { data: g } = await db.from("baby_gifts").select("id,status").eq("order_id", orderId).maybeSingle();
  if (!g) return false;
  if (g.status === "pending") {
    const paid = new Date();
    const exp = new Date(paid);
    exp.setMonth(exp.getMonth() + GIFT_MONTHS);
    await db.from("baby_gifts").update({ status: "ready", paid_at: paid.toISOString(), expires_at: exp.toISOString() }).eq("id", g.id).eq("status", "pending");
  }
  return true;
}

export async function voidGift(orderId: string) {
  await admin().from("baby_gifts").update({ status: "void" }).eq("order_id", orderId).in("status", ["pending", "ready"]);
}

function view(g: { code: string; to_name: string; from_name: string; message: string | null; credits: number; status: string; expires_at: string | null; created_at: string; redeemed_at?: string | null }) {
  const expired = g.status === "ready" && g.expires_at && new Date(g.expires_at) < new Date();
  return { code: g.code, toName: g.to_name, fromName: g.from_name, message: g.message, credits: g.credits, status: expired ? "expired" : g.status, expiresAt: g.expires_at, createdAt: g.created_at, redeemedAt: g.redeemed_at ?? null };
}

/** What the gift page shows to whoever opens the link. Nothing about the buyer beyond the name they wrote. */
export async function publicGift(code: string) {
  const { data: g } = await admin().from("baby_gifts").select("code,to_name,from_name,message,credits,status,expires_at,created_at").eq("code", cleanCode(code)).maybeSingle();
  if (!g || g.status === "pending") throw new ApiError(404, "We couldn't find this gift. Check the link and try again.");
  return view(g);
}

export async function buyerGifts(orgId: string) {
  const { data } = await admin().from("baby_gifts").select("code,to_name,from_name,message,credits,status,expires_at,created_at,redeemed_at").eq("buyer_org", orgId).neq("status", "pending").order("created_at", { ascending: false }).limit(30);
  return (data ?? []).map(view);
}

export async function giftForOrder(orgId: string, orderId: string) {
  const { data: g } = await admin().from("baby_gifts").select("code,to_name,from_name,message,credits,status,expires_at,created_at,redeemed_at").eq("order_id", orderId).eq("buyer_org", orgId).maybeSingle();
  if (!g) throw new ApiError(404, "Gift not found");
  return view(g);
}

/** The parent claims the gift: the photos go into their account, once. */
export async function redeemGift(ctx: AuthContext, code: string) {
  const db = admin();
  const { data: g } = await db.from("baby_gifts").select("*").eq("code", cleanCode(code)).maybeSingle();
  if (!g || g.status === "pending") throw new ApiError(404, "We couldn't find this gift. Check the link and try again.", "gift_missing");
  if (g.status === "redeemed") {
    if (g.redeemed_org === ctx.orgId) return { already: true, credits: g.credits, fromName: g.from_name, message: g.message };
    throw new ApiError(409, "This gift has already been claimed by another account.", "gift_claimed");
  }
  if (g.status === "void") throw new ApiError(410, "This gift was cancelled. Ask the person who sent it.", "gift_void");
  if (g.expires_at && new Date(g.expires_at) < new Date()) throw new ApiError(410, "This gift link has expired.", "gift_expired");
  if (g.buyer_org === ctx.orgId) throw new ApiError(409, "You bought this gift, so it can't be claimed from your own account. Send the link to the parents.", "gift_own");
  const now = new Date().toISOString();
  const { data: upd } = await db.from("baby_gifts").update({ status: "redeemed", redeemed_org: ctx.orgId, redeemed_user: ctx.userId, redeemed_at: now }).eq("id", g.id).eq("status", "ready").select("id");
  if (!upd?.length) throw new ApiError(409, "This gift has already been claimed.", "gift_claimed");
  try {
    await grantPaidCredits({ orgId: ctx.orgId, orderId: g.order_id, credits: g.credits, bonus: 0, channel: "baby" });
  } catch (e) {
    await db.from("baby_gifts").update({ status: "ready", redeemed_org: null, redeemed_user: null, redeemed_at: null }).eq("id", g.id);
    throw e;
  }
  await track("gift_redeemed", ctx, { credits: g.credits, app: "baby" });
  return { already: false, credits: g.credits, fromName: g.from_name, message: g.message };
}
