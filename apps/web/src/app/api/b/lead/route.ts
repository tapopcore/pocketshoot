import { z } from "zod";
import { body, json, publicHandler } from "@/lib/api";
import { admin } from "@/lib/supabase";
import { rateLimit } from "@/lib/observe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const Lead = z.object({
  phone: z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, "Enter a 10-digit Indian mobile number"),
  dueMonth: z.string().regex(/^\d{4}-\d{2}$/),
  consent: z.literal(true),
});

/** An expecting parent asks for a WhatsApp reminder after their baby arrives. */
export const POST = publicHandler(async (req) => {
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "0";
  if (!(await rateLimit(`lead:${ip}`, 5, 3600))) return json({ error: "Too many tries. Please try again later." }, 429);
  const b = await body(req, Lead);
  const due = new Date(`${b.dueMonth}-01T00:00:00Z`);
  const now = new Date();
  const max = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 10, 1));
  if (!(due >= new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) && due <= max)) return json({ error: "Pick the month your baby is due" }, 400);
  const phone = "+91" + b.phone.replace(/\D/g, "").slice(-10);
  const { error } = await admin().from("baby_leads").upsert({ phone, due_month: `${b.dueMonth}-01`, consent: true, source: "landing" }, { onConflict: "phone,due_month", ignoreDuplicates: true });
  if (error) return json({ error: "Couldn't save that. Please try again." }, 500);
  return json({ ok: true });
});
