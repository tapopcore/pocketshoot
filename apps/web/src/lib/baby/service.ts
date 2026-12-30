import "server-only";
import { mediaUrl } from "@/lib/media";
import sharp from "sharp";
import { toFile } from "openai";
import { admin } from "@/lib/supabase";
import { env } from "@/lib/env";
import { openai } from "@/lib/llm";
import { classifyHttpError } from "@/lib/providers";
import { getObject, putObject, removeObjects } from "@/lib/storage";
import { removePrefix } from "@/lib/retention";
import { isDisposableEmail, normalizeEmail } from "@/lib/credits";
import { rateLimit } from "@/lib/observe";
import { hmacHex, sha256 } from "@/lib/crypto";
import { clientIp, type AuthContext } from "@/lib/auth";
import { BABY_HIDDEN, BABY_SIZES, BABY_THEMES, babyPrompt, babyTheme, type BabySex, type BabyShape, type BabyState } from "./themes";

const MODEL = "gpt-image-2.5-sunburst";
/** "high" costs more per photo but keeps faces and fine detail noticeably better. */
const QUALITY = "high";
let fidelityOk = true; // turned off for this server instance if the model rejects input_fidelity
export const BABY_PACKS = [1, 8, 15, 25] as const;
/** Photos of the baby one account can keep at a time. The app shows the latest five. */
const MAX_REFS = 60;

export interface BabyProfile { baby_name: string | null; age_band: string | null; sex?: "boy" | "girl" | null; prefs: Record<string, unknown>; consent_at: string | null; free_photo_granted: boolean }

/** Stops one person farming free photos with throwaway addresses. The network limit is generous because Indian mobile networks share IPs. */
async function freePhotoAllowed(ctx: AuthContext) {
  if (ctx.email && isDisposableEmail(ctx.email)) return false;
  const ip = await clientIp();
  const net = ip.includes(":") ? ip.split(":").slice(0, 4).join(":") : ip;
  return rateLimit(`baby-free:${sha256(net).slice(0, 24)}`, 20, 86_400);
}

/** The one-free-photo list holds a scrambled code, never the email or phone itself, so it can outlive a deleted account. */
export function freePhotoKey(identity: string) {
  return `h1:${hmacHex(`${env.encryptionKey}:baby-free-photo`, identity)}`;
}

/** Scrambles entries saved before the list was private. Safe to run again; it finds nothing once done. */
export async function scrambleFreePhotoList() {
  const db = admin();
  const { data } = await db.from("baby_free_grants").select("identity_key").not("identity_key", "like", "h1:%").limit(200);
  for (const r of data ?? []) await db.from("baby_free_grants").update({ identity_key: freePhotoKey(r.identity_key) }).eq("identity_key", r.identity_key);
}

/** First visit on Baby Shoot: make the profile and give one free photo, once per person. */
export async function ensureBabyAccount(ctx: AuthContext, phone?: string | null): Promise<BabyProfile> {
  const db = admin();
  const { data: existing } = await db.from("baby_profiles").select("*").eq("organization_id", ctx.orgId).maybeSingle();
  if (existing) return existing as BabyProfile;
  await db.from("baby_profiles").insert({ organization_id: ctx.orgId, user_id: ctx.userId }).select().maybeSingle();
  const identity = freePhotoKey(ctx.email ? `email:${normalizeEmail(ctx.email)}` : phone ? `phone:${phone.replace(/\D/g, "").slice(-10)}` : `user:${ctx.userId}`);
  const { error } = (await freePhotoAllowed(ctx)) ? await db.from("baby_free_grants").insert({ identity_key: identity, organization_id: ctx.orgId }) : { error: { message: "not eligible" } };
  if (!error) {
    await db.rpc("grant_credits", {
      p_org: ctx.orgId, p_kind: "trial", p_entry_type: "trial", p_quantity: 1, p_expires_at: null,
      p_source_type: "baby_free_photo", p_source_ref: ctx.userId, p_idempotency_key: `babyfree:${identity}`,
    });
    await db.from("baby_profiles").update({ free_photo_granted: true }).eq("organization_id", ctx.orgId);
  }
  const { data } = await db.from("baby_profiles").select("*").eq("organization_id", ctx.orgId).single();
  return data as BabyProfile;
}

export async function babyBalance(orgId: string): Promise<number> {
  const { data } = await admin().rpc("baby_balance", { p_org: orgId });
  return (data as number | null) ?? 0;
}

export async function babyPacks() {
  const { data } = await admin().from("pricing_packs").select("id,code,name,credits,price_minor,badge").eq("channel", "baby").eq("active", true).order("sort");
  return data ?? [];
}

/** Store one photo of the baby that the parent added. Rejects screenshots and tiny files. */
export async function saveRef(orgId: string, file: File) {
  if (file.size > 15 * 1024 * 1024) throw new BabyError(413, "too_large", "That photo is too large. Try another one.");
  let buf: Buffer, w = 0, h = 0;
  try {
    const src = sharp(Buffer.from(await file.arrayBuffer()), { failOn: "none" }).rotate();
    const m = await src.metadata();
    w = m.autoOrient?.width ?? m.width ?? 0; h = m.autoOrient?.height ?? m.height ?? 0;
    buf = await src.resize(2048, 2048, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 92 }).toBuffer();
  } catch { throw new BabyError(400, "bad_image", "That file doesn't look like a photo we can read."); }
  if (Math.max(w, h) < 1000) throw new BabyError(422, "too_small", "Too small. Add the original photo, not a screenshot.");
  const db = admin();
  const { count } = await db.from("baby_refs").select("id", { count: "exact", head: true }).eq("organization_id", orgId);
  if ((count ?? 0) >= MAX_REFS) throw new BabyError(409, "too_many", "You have a lot of photos saved. Remove some old ones first.");
  const { data, error } = await db.from("baby_refs").insert({ organization_id: orgId, storage_key: "pending", width: w, height: h }).select("id").single();
  if (error) throw error;
  const key = `baby-refs/${orgId}/${data.id}.jpg`;
  try {
    await putObject("uploads", key, buf, "image/jpeg");
  } catch (e) {
    await db.from("baby_refs").delete().eq("id", data.id);
    throw e;
  }
  await db.from("baby_refs").update({ storage_key: key }).eq("id", data.id);
  return { id: data.id as string };
}

export class BabyError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}

export async function surpriseBalance(orgId: string): Promise<number> {
  const { data } = await admin().rpc("baby_surprise_balance", { p_org: orgId });
  return (data as number | null) ?? 0;
}

/**
 * Surprise me: we pick the set, never the parent, so the surprise price only ever buys a random set.
 * Prefers a set this family hasn't made yet, spread across styles.
 */
export async function startSurprise(ctx: AuthContext, input: { shape: BabyShape; refIds: string[]; pay: "surprise" | "credits"; avoid?: string[] }) {
  if (!BABY_SIZES[input.shape]) throw new BabyError(400, "bad_request", "Unknown photo shape.");
  const db = admin();
  const { data: refs } = await db.from("baby_refs").select("id").eq("organization_id", ctx.orgId).in("id", input.refIds.slice(0, 5));
  if (!refs?.length) throw new BabyError(400, "no_photos", "Add at least one photo of your baby.");
  const { data: made } = await db.from("baby_photos").select("theme_id").eq("organization_id", ctx.orgId).limit(2000);
  const seen = new Set((made ?? []).map((m) => m.theme_id as string));
  const avoid = new Set((input.avoid ?? []).slice(0, 20));
  const live = BABY_THEMES.filter((t) => !BABY_HIDDEN.has(t.id));
  const pools = [live.filter((t) => !seen.has(t.id) && !avoid.has(t.id)), live.filter((t) => !avoid.has(t.id)), live];
  const pool = pools.find((p) => p.length)!;
  const fams = [...new Set(pool.map((t) => t.family))];
  const fam = fams[Math.floor(Math.random() * fams.length)];
  const inFam = pool.filter((t) => t.family === fam);
  const theme = inFam[Math.floor(Math.random() * inFam.length)];
  const { data: shoot, error } = await db.from("baby_shoots").insert({ organization_id: ctx.orgId, user_id: ctx.userId, shape: input.shape, ref_ids: refs.map((r) => r.id), credits_spent: input.pay === "credits" ? 1 : 0, paid_with: input.pay }).select("id").single();
  if (error) throw error;
  // The photo is saved before the credit is taken, so a credit is never spent on nothing.
  const { error: pe } = await db.from("baby_photos").insert({ shoot_id: shoot.id, organization_id: ctx.orgId, idx: 0, theme_id: theme.id, moment: Math.floor(Math.random() * 4) });
  if (pe) { await db.from("baby_shoots").delete().eq("id", shoot.id); throw pe; }
  const { data: ok } = input.pay === "surprise"
    ? await db.rpc("baby_surprise_spend", { p_org: ctx.orgId, p_source: `shoot:${shoot.id}` })
    : await db.rpc("baby_spend", { p_org: ctx.orgId, p_shoot: shoot.id, p_quantity: 1 });
  if (!ok) { await db.from("baby_shoots").delete().eq("id", shoot.id); return null; }
  return { id: shoot.id as string, themeId: theme.id };
}

/** Create a shoot, spend its credits and queue every photo. Returns null when the wallet is short. */
export async function startShoot(ctx: AuthContext, input: { themeIds: string[]; shape: BabyShape; refIds: string[] }) {
  const themes = input.themeIds.map(babyTheme);
  if (!themes.length || themes.length > 25 || themes.some((t) => !t || BABY_HIDDEN.has(t.id))) throw new BabyError(400, "bad_request", "Pick between 1 and 25 sets.");
  if (!BABY_SIZES[input.shape]) throw new BabyError(400, "bad_request", "Unknown photo shape.");
  const db = admin();
  const { data: refs } = await db.from("baby_refs").select("id").eq("organization_id", ctx.orgId).in("id", input.refIds.slice(0, 5));
  if (!refs?.length) throw new BabyError(400, "no_photos", "Add at least one photo of your baby.");
  const { data: shoot, error } = await db.from("baby_shoots").insert({ organization_id: ctx.orgId, user_id: ctx.userId, shape: input.shape, ref_ids: refs.map((r) => r.id), credits_spent: themes.length }).select("id").single();
  if (error) throw error;
  const n = themes.length;
  // The photos are saved before the credits are taken, so credits are never spent on nothing.
  const { error: pe } = await db.from("baby_photos").insert(themes.map((t, i) => ({ shoot_id: shoot.id, organization_id: ctx.orgId, idx: i, theme_id: t!.id, moment: n === 1 ? 0 : i % 12 })));
  if (pe) { await db.from("baby_shoots").delete().eq("id", shoot.id); throw pe; }
  const { data: ok } = await db.rpc("baby_spend", { p_org: ctx.orgId, p_shoot: shoot.id, p_quantity: n });
  if (!ok) { await db.from("baby_shoots").delete().eq("id", shoot.id); return null; }
  return shoot.id as string;
}

/** Make every queued photo of a shoot, a few at a time. Failed photos give their credit back. */
export async function runShoot(shootId: string) {
  const db = admin();
  const { data: shoot } = await db.from("baby_shoots").select("*").eq("id", shootId).single();
  if (!shoot) return;
  const refs = await loadRefs(shoot.organization_id, shoot.ref_ids);
  const { data: prof } = await db.from("baby_profiles").select("sex").eq("organization_id", shoot.organization_id).maybeSingle();
  const sex = (prof?.sex ?? null) as BabySex;
  const { data: photos } = await db.from("baby_photos").select("id").eq("shoot_id", shootId).eq("status", "queued").order("idx");
  const queue = [...(photos ?? [])];
  const worker = async () => { for (let p = queue.shift(); p; p = queue.shift()) await makePhoto(p.id, refs, shoot.shape as BabyShape, { sex }); };
  await Promise.all(Array.from({ length: Math.min(queue.length > 15 ? 8 : 6, queue.length) }, worker));
  await finishIfDone(shootId);
}

async function loadRefs(orgId: string, ids: string[]) {
  const { data } = await admin().from("baby_refs").select("storage_key").eq("organization_id", orgId).in("id", ids);
  const out: Buffer[] = [];
  for (const r of data ?? []) { try { out.push(await sharp(await getObject("uploads", r.storage_key)).resize(1536, 1536, { fit: "inside", withoutEnlargement: true }).png().toBuffer()); } catch { /* deleted photo */ } }
  return out;
}

async function finishIfDone(shootId: string) {
  const db = admin();
  const { count } = await db.from("baby_photos").select("id", { count: "exact", head: true }).eq("shoot_id", shootId).in("status", ["queued", "running"]);
  if (count) return;
  const { data: done } = await db.from("baby_shoots").update({ status: "done", finished_at: new Date().toISOString() }).eq("id", shootId).eq("status", "running").select("organization_id, ref_ids").maybeSingle();
  if (done) await dropRefsIfAsked(done.organization_id, done.ref_ids);
}

/** "Delete my photos after each shoot" is done here, so it happens even when the parent has closed the app. */
async function dropRefsIfAsked(orgId: string, refIds: string[]) {
  const db = admin();
  const { data: prof } = await db.from("baby_profiles").select("prefs").eq("organization_id", orgId).maybeSingle();
  if ((prof?.prefs as { keep?: boolean } | null)?.keep !== false) return;
  const { count } = await db.from("baby_shoots").select("id", { count: "exact", head: true }).eq("organization_id", orgId).eq("status", "running");
  if (count) return; // another shoot may still need them; it cleans up when it ends
  const { data: refs } = await db.from("baby_refs").select("id, storage_key").eq("organization_id", orgId).in("id", refIds);
  if (!refs?.length) return;
  await removeObjects("uploads", refs.map((r) => r.storage_key));
  await db.from("baby_refs").delete().in("id", refs.map((r) => r.id));
}

/**
 * Picks up work left behind when a server stopped half way: for one shoot, or for all of them from the minute worker.
 * Returns the shoots that still have photos to make.
 */
export async function recoverShoots(shootId?: string): Promise<string[]> {
  const db = admin();
  const stale = new Date(Date.now() - 6 * 60_000).toISOString();
  let q = db.from("baby_photos").select("id, shoot_id, organization_id, storage_key, attempts").eq("status", "running").lt("started_at", stale);
  if (shootId) q = q.eq("shoot_id", shootId);
  const { data: stuck } = await q.limit(50);
  const touched = new Set<string>();
  for (const p of stuck ?? []) {
    // A stopped remake goes back to its finished first take. A photo that keeps stopping is failed and its credit returned.
    const next = p.storage_key ? { status: "done" } : p.attempts >= 2 ? { status: "failed", error_code: "stopped", finished_at: new Date().toISOString() } : { status: "queued", attempts: p.attempts + 1 };
    const { data: moved } = await db.from("baby_photos").update(next).eq("id", p.id).eq("status", "running").lt("started_at", stale).select("id");
    if (!moved?.length) continue;
    if (next.status === "failed") await refundPhoto(p.organization_id, p.id);
    if (next.status !== "queued") touched.add(p.shoot_id);
  }
  for (const id of touched) await finishIfDone(id);
  // One server run lasts at most 5 minutes, so photos still waiting after that have nobody working on them.
  let w = db.from("baby_photos").select("shoot_id").eq("status", "queued").lt("created_at", new Date(Date.now() - 5.5 * 60_000).toISOString());
  if (shootId) w = w.eq("shoot_id", shootId);
  const { data: waiting } = await w.limit(100);
  const ids = [...new Set((waiting ?? []).map((x) => x.shoot_id as string))];
  if (!ids.length) return [];
  const { data: busy } = await db.from("baby_photos").select("shoot_id").eq("status", "running").in("shoot_id", ids);
  const active = new Set((busy ?? []).map((x) => x.shoot_id as string));
  return ids.filter((id) => !active.has(id));
}

/** Make one photo. Two tries; after that the photo is marked failed and its credit returned. */
export async function makePhoto(photoId: string, refs: Buffer[], shape: BabyShape, opts: { remake?: boolean; sex?: BabySex } = {}) {
  const db = admin();
  let claim = db.from("baby_photos").update({ status: "running", started_at: new Date().toISOString() }).eq("id", photoId).eq("status", opts.remake ? "done" : "queued");
  if (opts.remake) claim = claim.eq("remade", false); // one free remake, even if two requests arrive together
  const { data: claimed } = await claim.select("*").maybeSingle();
  if (!claimed) return;
  const theme = babyTheme(claimed.theme_id)!;
  const m0 = claimed.moment as number;
  const state: BabyState = m0 % 3 === 2 ? "awake" : "asleep";
  const moment = Math.floor(m0 / 3) + (m0 % 3) + (opts.remake ? 5 : 0);
  const prompt = babyPrompt(theme, state, refs.length, moment, false, shape, opts.sex ?? null, !!(opts.remake && claimed.storage_key));
  // A remake also sends the first take, so the set and framing stay the same and only the baby is re-taken.
  let anchor: Buffer | null = null;
  if (opts.remake && claimed.storage_key) { try { anchor = await sharp(await getObject("outputs", claimed.storage_key)).resize(1024, 1024, { fit: "inside" }).png().toBuffer(); } catch { anchor = null; } }
  const size = BABY_SIZES[shape];
  let lastCode = "failed";
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      if (!env.openaiKey || !refs.length) throw Object.assign(new Error("not ready"), { status: 503 });
      const input = await Promise.all([...refs, ...(anchor ? [anchor] : [])].map((b, i) => toFile(b, `baby-${i}.png`, { type: "image/png" })));
      const params: Record<string, unknown> = { model: MODEL, prompt: anchor ? prompt : prompt.replace(/\nThe last image is the earlier take[^\n]*/, ""), image: input, size: `${size.width}x${size.height}`, quality: QUALITY, output_format: "png", n: 1 };
      if (fidelityOk) params.input_fidelity = "high";
      let res: { data?: { b64_json?: string }[] };
      try { res = (await openai().images.edit(params as never, { timeout: 280_000, maxRetries: 0 })) as unknown as typeof res; }
      catch (e) {
        const msg = String((e as Error).message ?? e);
        if (fidelityOk && /input_fidelity/i.test(msg)) { fidelityOk = false; delete params.input_fidelity; res = (await openai().images.edit(params as never, { timeout: 280_000, maxRetries: 0 })) as unknown as typeof res; }
        else throw e;
      }
      const b64 = res.data?.[0]?.b64_json;
      if (!b64) throw Object.assign(new Error("empty"), { status: 502 });
      const jpeg = await sharp(Buffer.from(b64, "base64")).jpeg({ quality: 93, chromaSubsampling: "4:4:4" }).toBuffer();
      const key = `baby/${claimed.organization_id}/${claimed.shoot_id}/${claimed.idx}${opts.remake ? "-b" : ""}.jpg`;
      await putObject("outputs", key, jpeg, "image/jpeg");
      const { data: saved, error: se } = await db.from("baby_photos").update(opts.remake
        ? { status: "done", first_key: claimed.storage_key, storage_key: key, remade: true, kept: "new", finished_at: new Date().toISOString() }
        : { status: "done", storage_key: key, finished_at: new Date().toISOString() }).eq("id", photoId).eq("status", "running").select("id");
      // Deleted by the parent while it was being made (or the whole account was): the new file must not stay behind.
      if (!se && !saved?.length) await removeObjects("outputs", [key]);
      return;
    } catch (e) {
      const err = e as { status?: number; message?: string };
      const c = classifyHttpError(err.status, err.message ?? String(e));
      lastCode = c.code;
      if (!c.retryable || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 4000));
    }
  }
  if (opts.remake) {
    // The first take stays; the remake can be tried again later.
    await db.from("baby_photos").update({ status: "done", error_code: lastCode }).eq("id", photoId).eq("status", "running");
    return;
  }
  const { data: failed } = await db.from("baby_photos").update({ status: "failed", error_code: lastCode, finished_at: new Date().toISOString() }).eq("id", photoId).eq("status", "running").select("id");
  if (!failed?.length) return;
  await refundPhoto(claimed.organization_id, photoId);
}

export async function refundPhoto(orgId: string, photoId: string) {
  const db = admin();
  // A surprise photo was paid at the surprise price, so it comes back as a surprise photo.
  const { data: ph } = await db.from("baby_photos").select("baby_shoots(paid_with)").eq("id", photoId).maybeSingle();
  if ((ph?.baby_shoots as { paid_with?: string } | null)?.paid_with === "surprise") {
    const { error } = await db.rpc("baby_surprise_add", { p_org: orgId, p_n: 1, p_source: `refund:${photoId}` });
    if (!error) await db.from("baby_photos").update({ refunded: true }).eq("id", photoId);
    return;
  }
  const { error } = await db.rpc("grant_credits", {
    p_org: orgId, p_kind: "restored", p_entry_type: "adjustment_credit", p_quantity: 1, p_expires_at: null,
    p_source_type: "baby_failed_photo", p_source_ref: photoId, p_idempotency_key: `babyrefund:${photoId}`, p_note: "Photo didn't work, credit returned",
  });
  if (!error) await db.from("baby_photos").update({ refunded: true }).eq("id", photoId);
}

export async function shootView(orgId: string, shootId?: string) {
  const db = admin();
  let q = db.from("baby_shoots").select("id,shape,status,created_at,ref_ids,baby_photos(id,idx,theme_id,status,storage_key,first_key,kept,remade,refunded,feedback)").eq("organization_id", orgId).order("created_at", { ascending: false });
  if (shootId) q = q.eq("id", shootId);
  const { data } = await q.limit(shootId ? 1 : 100);
  // Each finished photo carries stable signed links to cached, resized copies, so the app loads them
  // straight from the CDN instead of through an authenticated function call per image.
  const urls = (key: string | null) => (key ? { t: mediaUrl("outputs", key, 640), v: mediaUrl("outputs", key, 1080) } : null);
  return (data ?? []).map((s) => ({ ...s, baby_photos: ((s as unknown as { baby_photos: { idx: number; status: string; storage_key: string | null; first_key: string | null }[] }).baby_photos ?? []).filter((p) => p.status !== "deleted").sort((a, b) => a.idx - b.idx)
    .map((p) => (p.status === "done" ? { ...p, urls: { new: urls(p.storage_key), first: urls(p.first_key) } } : p)) }));
}

/** Erase everything Baby Shoot holds for this workspace. Paid orders and invoices stay, as tax law requires. */
export async function deleteBabyData(orgId: string) {
  const db = admin();
  const { data: refs } = await db.from("baby_refs").select("storage_key").eq("organization_id", orgId);
  const { data: photos } = await db.from("baby_photos").select("storage_key,first_key").eq("organization_id", orgId);
  const outKeys = (photos ?? []).flatMap((p) => [p.storage_key, p.first_key]).filter((k): k is string => !!k);
  if (refs?.length) await removeObjects("uploads", refs.map((r) => r.storage_key));
  if (outKeys.length) await removeObjects("outputs", outKeys);
  // Sweep the folders too, in case a file was left without a record.
  await removePrefix("uploads", `baby-refs/${orgId}`);
  await removePrefix("outputs", `baby/${orgId}`);
  await db.from("baby_reviews").delete().eq("organization_id", orgId);
  await db.from("baby_shoots").delete().eq("organization_id", orgId);
  await db.from("baby_refs").delete().eq("organization_id", orgId);
  await db.from("baby_profiles").delete().eq("organization_id", orgId);
}
