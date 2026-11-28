import { z } from "zod";
import { body, handler } from "@/lib/api";
import { admin } from "@/lib/supabase";
import { ensureBabyAccount } from "@/lib/baby/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Review = z.object({
  rating: z.number().int().min(1).max(5),
  body: z.string().trim().min(10).max(600),
  name: z.string().trim().max(40).optional(),
  city: z.string().trim().max(40).optional(),
  show: z.boolean().optional(),
});

/** A parent's review from the app. It is stored unapproved; only reviews we approve, with consent, appear on baby-shoot.com. */
export const POST = handler(async (req, ctx) => {
  const r = await body(req, Review);
  const profile = await ensureBabyAccount(ctx);
  const db = admin();
  const ages: Record<string, string> = { "u2": "under 2 weeks", "2-4": "2 to 4 weeks", "1-2": "1 to 2 months", "2+": "over 2 months" };
  await db.from("baby_reviews").upsert({
    organization_id: ctx.orgId,
    rating: r.rating,
    body: r.body,
    name: r.name || null,
    city: r.city || null,
    baby_age: ages[(profile as { age_band?: string })?.age_band ?? ""] ?? null,
    can_show: !!r.show && !!r.name,
    source: "app",
    approved: false,
  }, { onConflict: "organization_id" });
  return { ok: true };
});
