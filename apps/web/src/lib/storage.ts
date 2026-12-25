import "server-only";
import { AwsClient } from "aws4fetch";
import { admin } from "./supabase";
import { mediaUrl, type MediaBucket } from "./media";

export type Bucket = "uploads" | "originals" | "outputs" | "brand" | "public";

/*
 * Private photos live in Cloudflare R2 when the R2_* settings are present, and in
 * Supabase Storage otherwise. While files are being moved across, every read looks in
 * R2 first and falls back to Supabase, so nothing breaks half way through.
 *
 * In R2 everything sits in one bucket, with the old bucket name as the first folder:
 * outputs/baby/<org>/<shoot>/1.jpg. The public bucket (logos, example photos) stays on
 * Supabase, because R2 files are never made public.
 */

const R2_ACCOUNT = process.env.R2_ACCOUNT_ID ?? "";
const R2_BUCKET = process.env.R2_BUCKET ?? "";
const R2_KEY = process.env.R2_ACCESS_KEY_ID ?? "";
const R2_SECRET = process.env.R2_SECRET_ACCESS_KEY ?? "";

export const r2Enabled = Boolean(R2_ACCOUNT && R2_BUCKET && R2_KEY && R2_SECRET);

let client: AwsClient | null = null;
function r2() {
  client ??= new AwsClient({ accessKeyId: R2_KEY, secretAccessKey: R2_SECRET, service: "s3", region: "auto" });
  return client;
}

const enc = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const r2Base = () => `https://${R2_ACCOUNT}.r2.cloudflarestorage.com/${R2_BUCKET}`;
const r2Url = (bucket: Bucket, key: string) => `${r2Base()}/${enc(`${bucket}/${key}`)}`;
const onR2 = (bucket: Bucket) => r2Enabled && bucket !== "public";

async function r2Send(method: string, url: string, init: RequestInit = {}) {
  return r2().fetch(url, { method, ...init });
}

async function r2Exists(bucket: Bucket, key: string): Promise<boolean> {
  const res = await r2Send("HEAD", r2Url(bucket, key));
  return res.ok;
}

async function r2Presign(bucket: Bucket, key: string, seconds: number, download?: string, method = "GET"): Promise<string> {
  const u = new URL(r2Url(bucket, key));
  u.searchParams.set("X-Amz-Expires", String(Math.min(Math.max(seconds, 1), 604800)));
  if (download) u.searchParams.set("response-content-disposition", `attachment; filename="${download.replace(/"/g, "")}"`);
  const signed = await r2().sign(u.toString(), { method, aws: { signQuery: true } });
  return signed.url;
}

export function publicUrl(key: string) {
  return admin().storage.from("public").getPublicUrl(key).data.publicUrl;
}

export async function putObject(bucket: Bucket, key: string, data: Buffer, contentType: string) {
  if (onR2(bucket)) {
    const res = await r2Send("PUT", r2Url(bucket, key), { body: new Uint8Array(data), headers: { "content-type": contentType, "content-length": String(data.byteLength) } });
    if (!res.ok) throw new Error(`Storage upload failed: R2 ${res.status}`);
    return;
  }
  const { error } = await admin().storage.from(bucket).upload(key, data, { contentType, upsert: true, cacheControl: "3600" });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
}

/** Reads a file and its type. R2 first, then Supabase for files not moved yet. */
export async function getObjectWithType(bucket: Bucket, key: string): Promise<{ data: Buffer; type: string }> {
  if (onR2(bucket)) {
    const res = await r2Send("GET", r2Url(bucket, key));
    if (res.ok) return { data: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "application/octet-stream" };
    if (res.status !== 404) throw new Error(`Storage download failed for ${bucket}/${key}: R2 ${res.status}`);
  }
  const { data, error } = await admin().storage.from(bucket).download(key);
  if (error || !data) throw new Error(`Storage download failed for ${bucket}/${key}: ${error?.message}`);
  return { data: Buffer.from(await data.arrayBuffer()), type: data.type || "application/octet-stream" };
}

export async function getObject(bucket: Bucket, key: string): Promise<Buffer> {
  return (await getObjectWithType(bucket, key)).data;
}

/** Deletes from both places, so a file that was moved or not moved is gone either way. */
export async function removeObjects(bucket: Bucket, keys: string[]) {
  const list = [...new Set(keys.filter(Boolean))];
  if (list.length === 0) return;
  if (onR2(bucket)) {
    for (let i = 0; i < list.length; i += 20) {
      await Promise.all(list.slice(i, i + 20).map(async (k) => {
        for (let t = 0; t < 3; t++) {
          const res = await r2Send("DELETE", r2Url(bucket, k)).catch(() => null);
          if (res && (res.ok || res.status === 404)) return;
        }
        // Say so instead of pretending: a photo someone asked us to delete must really be gone.
        throw new Error(`Storage delete failed for ${bucket}/${k}`);
      }));
    }
  }
  for (let i = 0; i < list.length; i += 500) await admin().storage.from(bucket).remove(list.slice(i, i + 500));
}

/** Short-lived signed URL for viewing or downloading a private object. */
export async function signedUrl(bucket: Bucket, key: string, seconds = 600, download?: string): Promise<string> {
  if (onR2(bucket) && (await r2Exists(bucket, key))) return r2Presign(bucket, key, seconds, download);
  const { data, error } = await admin().storage.from(bucket).createSignedUrl(key, seconds, download ? { download } : undefined);
  if (error || !data) throw new Error(`Could not sign URL: ${error?.message}`);
  return data.signedUrl;
}

/** Short-lived signed links for many objects at once (downloads and AI providers). For showing photos use viewUrls. */
export async function signedUrls(bucket: Bucket, keys: string[], seconds = 600): Promise<Record<string, string>> {
  const unique = [...new Set(keys.filter(Boolean))];
  if (unique.length === 0) return {};
  const out: Record<string, string> = {};
  let rest = unique;
  if (onR2(bucket)) {
    const found = await Promise.all(unique.map(async (k) => ((await r2Exists(bucket, k)) ? k : null)));
    await Promise.all(found.filter((k): k is string => !!k).map(async (k) => { out[k] = await r2Presign(bucket, k, seconds); }));
    rest = unique.filter((k) => !out[k]);
  }
  if (rest.length) {
    const { data } = await admin().storage.from(bucket).createSignedUrls(rest, seconds);
    for (const row of data ?? []) if (row.path && row.signedUrl) out[row.path] = row.signedUrl;
  }
  return out;
}

/**
 * Signed upload URL so browsers and phones upload straight to private storage.
 * Stays on Supabase: these are temporary drop files that are copied into R2 straight
 * after upload, and uploading to R2 from a browser would also need CORS set on the bucket.
 */
export async function signedUpload(bucket: Bucket, key: string) {
  const { data, error } = await admin().storage.from(bucket).createSignedUploadUrl(key);
  if (error || !data) throw new Error(`Could not create upload URL: ${error?.message}`);
  return { url: data.signedUrl, token: data.token, path: data.path };
}

/** Lists file names (not folders) directly under a folder, newest name first when asked. Merges R2 and Supabase. */
export async function listFiles(bucket: Bucket, folder: string, limit = 1000): Promise<string[]> {
  const names = new Set<string>();
  if (onR2(bucket)) {
    let token = "";
    do {
      const u = new URL(r2Base());
      u.searchParams.set("list-type", "2");
      u.searchParams.set("prefix", `${bucket}/${folder.replace(/\/$/, "")}/`);
      u.searchParams.set("delimiter", "/");
      u.searchParams.set("max-keys", "1000");
      if (token) u.searchParams.set("continuation-token", token);
      const res = await r2Send("GET", u.toString());
      if (!res.ok) break;
      const xml = await res.text();
      for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) names.add(decodeXml(m[1]).split("/").pop()!);
      token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? decodeXml(xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "") : "";
    } while (token && names.size < limit);
  }
  const { data } = await admin().storage.from(bucket).list(folder, { limit });
  for (const f of data ?? []) if (f.id) names.add(f.name);
  return [...names].slice(0, limit);
}

/** Every key under a prefix, in R2 (recursive). Used to delete a whole workspace. */
export async function listR2Prefix(bucket: Bucket, prefix: string): Promise<string[]> {
  if (!onR2(bucket)) return [];
  const keys: string[] = [];
  let token = "";
  do {
    const u = new URL(r2Base());
    u.searchParams.set("list-type", "2");
    u.searchParams.set("prefix", `${bucket}/${prefix.replace(/\/$/, "")}/`);
    u.searchParams.set("max-keys", "1000");
    if (token) u.searchParams.set("continuation-token", token);
    const res = await r2Send("GET", u.toString());
    if (!res.ok) break;
    const xml = await res.text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(decodeXml(m[1]).slice(bucket.length + 1));
    token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? decodeXml(xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1] ?? "") : "";
  } while (token);
  return keys;
}

function decodeXml(s: string) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

/** Copies one file from Supabase into R2. Returns false when there was nothing to copy. Used by the move-across job. */
export async function copyToR2(bucket: Bucket, key: string): Promise<"copied" | "already" | "missing"> {
  if (!onR2(bucket)) throw new Error("R2 is not set up");
  if (await r2Exists(bucket, key)) return "already";
  const { data, error } = await admin().storage.from(bucket).download(key);
  if (error || !data) return "missing";
  const res = await r2Send("PUT", r2Url(bucket, key), { body: new Uint8Array(await data.arrayBuffer()), headers: { "content-type": data.type || "application/octet-stream" } });
  if (!res.ok) throw new Error(`R2 ${res.status} for ${bucket}/${key}`);
  return "copied";
}

/** Stable view links for photos shown in the app. No network call: links are signed locally. */
export function viewUrls(bucket: MediaBucket, keys: string[], width: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of new Set(keys.filter(Boolean))) out[k] = mediaUrl(bucket, k, width);
  return out;
}
