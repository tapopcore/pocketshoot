import { after } from "next/server";
import { ApiError, handler } from "@/lib/api";
import { recoverShoots, runShoot, shootView } from "@/lib/baby/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Status of one shoot. Restarts photos that got stuck (for example after a server restart). */
export const GET = handler<{ id: string }>(async (req, ctx, { id }) => {
  const [shoot] = await shootView(ctx.orgId, id);
  if (!shoot) throw new ApiError(404, "Shoot not found");
  // Photos are claimed one at a time, so two runs never make the same photo twice.
  if (shoot.baby_photos.some((p) => p.status === "queued" || p.status === "running") && (await recoverShoots(id)).length) after(() => runShoot(id));
  return { shoot };
});
