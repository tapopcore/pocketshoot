import { ApiError, handler } from "@/lib/api";
import { deleteBabyData } from "@/lib/baby/service";
import { admin } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Delete my account: erases photos, shoots and details, then the sign-in itself. Paid invoices stay for tax records. */
export const DELETE = handler(async (req, ctx) => {
  await deleteBabyData(ctx.orgId);
  if (ctx.userId) {
    const { error } = await admin().auth.admin.deleteUser(ctx.userId, true);
    if (error) throw new ApiError(500, "Your photos are deleted, but we couldn't close the account. Please try again.");
    // The account row stays because invoices point to it, but nothing in it names the person any more.
    await admin().from("profiles").update({ email: `deleted-${ctx.userId}@deleted.invalid`, name: null, status: "deleted" }).eq("id", ctx.userId);
    await admin().from("organizations").update({ name: "Deleted account" }).eq("id", ctx.orgId).eq("owner_user_id", ctx.userId);
  }
  return { ok: true };
});
