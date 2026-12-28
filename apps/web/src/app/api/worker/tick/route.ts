import { randomUUID } from "node:crypto";
import { json, publicHandler } from "@/lib/api";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { after } from "next/server";
import { recoverShoots, runShoot, scrambleFreePhotoList } from "@/lib/baby/service";
import { expireBabyRefs } from "@/lib/alerts";
import { logError, rateLimit } from "@/lib/observe";
import { runTick, runInternalQaJob } from "@/lib/pipeline";

export const maxDuration = 300;

/** Baby Shoot: finish shoots whose server stopped while the parent was away, and delete added photos on time. */
async function babyUpkeep() {
  try {
    const ids = (await recoverShoots()).slice(0, 2);
    await Promise.all(ids.map((id) => runShoot(id)));
    if (await rateLimit("baby-expire", 1, 3600)) { await scrambleFreePhotoList(); await expireBabyRefs(); }
  } catch (e) { await logError("baby.upkeep", (e as Error).message); }
}

/** Queue worker. Called by pg_cron every minute and right after a job is submitted. */
export const POST = publicHandler(async (req) => {
  const auth = req.headers.get("authorization") ?? "";
  if (!env.cronSecret || !safeEqual(auth, `Bearer ${env.cronSecret}`)) return json({ error: "unauthorized" }, 401);
  const qaJob=new URL(req.url).searchParams.get("qaJob");
  if(qaJob){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(qaJob))return json({error:"invalid diagnostic id"},400);return runInternalQaJob(qaJob);}
  after(babyUpkeep);
  return runTick(`w-${randomUUID().slice(0, 8)}`, 280_000);
});
