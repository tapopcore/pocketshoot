import { requirePlatform } from "@/lib/auth";
import { admin } from "@/lib/supabase";
import { copyToR2, r2Enabled, type Bucket } from "@/lib/storage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Copies every private photo from Supabase Storage into Cloudflare R2, a batch at a time.
 * Platform admins only. Nothing is deleted from Supabase here: the app reads R2 first and
 * falls back to Supabase, so the old copies stay as a safety net until we remove them later.
 */
const BUCKETS: Bucket[] = ["uploads", "originals", "outputs", "brand"];
const BUDGET_MS = 240_000;

async function allKeys(bucket: Bucket): Promise<string[]> {
  const storage = admin().storage.from(bucket);
  const out: string[] = [];
  const walk = async (path: string) => {
    for (let offset = 0; ; offset += 1000) {
      const { data, error } = await storage.list(path, { limit: 1000, offset, sortBy: { column: "name", order: "asc" } });
      if (error) throw new Error(`${bucket}: ${error.message}`);
      if (!data?.length) break;
      for (const d of data) {
        const full = path ? `${path}/${d.name}` : d.name;
        if (d.id) out.push(full); else await walk(full);
      }
      if (data.length < 1000) break;
    }
  };
  await walk("");
  return out;
}

const page = (body: string) => new Response(
  `<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><title>Move photos to R2</title>
<body style="font:16px/1.55 system-ui;max-width:600px;margin:40px auto;padding:0 16px;color:#1d1a16">${body}</body>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
);

export async function GET() {
  try { await requirePlatform("platform_admin"); } catch { return page("<p>Sign in to PocketShoot as a platform admin first, then open this page again.</p>"); }
  if (!r2Enabled) return page("<h2>R2 is not connected yet</h2><p>Add the four R2 settings in Vercel, redeploy, then open this page again.</p>");
  return page(`<h2>Move photos to Cloudflare R2</h2>
<p>This copies every private photo across. Nothing is deleted from Supabase, and the app keeps working the whole time. You can close the page and run it again later: it carries on where it stopped.</p>
<button id=go style="font:600 16px system-ui;padding:14px 22px;border-radius:999px;border:0;background:#1d1a16;color:#fff;cursor:pointer">Start moving</button>
<pre id=log style="white-space:pre-wrap;background:#f6f2ec;padding:14px;border-radius:12px;margin-top:20px;min-height:3em"></pre>
<script>
const log=document.getElementById('log'),go=document.getElementById('go');
const line=t=>{log.textContent+=t+'\\n'};
go.onclick=async()=>{go.disabled=true;go.textContent='Moving…';
 const buckets=${JSON.stringify(BUCKETS)};let total={copied:0,already:0,missing:0,failed:0};
 for(const b of buckets){let offset=0;
  for(;;){const r=await fetch('?bucket='+b+'&offset='+offset,{method:'POST'});
   const j=await r.json().catch(()=>({error:'Server did not answer. Press Start again to carry on.'}));
   if(j.error){line(b+': '+j.error);go.disabled=false;go.textContent='Carry on';return}
   for(const k in total)total[k]+=j[k]||0;
   line(b+': '+j.next+' of '+j.total+' checked');offset=j.next;if(j.done)break}}
 line('\\nAll done. Copied '+total.copied+', already there '+total.already+', missing '+total.missing+', failed '+total.failed+'.');
 go.textContent='Done'};
</script>`);
}

export async function POST(req: Request) {
  try { await requirePlatform("platform_admin"); } catch { return Response.json({ error: "Sign in as a platform admin." }, { status: 401 }); }
  if (!r2Enabled) return Response.json({ error: "R2 is not connected yet." }, { status: 400 });
  const q = new URL(req.url).searchParams;
  const bucket = q.get("bucket") as Bucket;
  if (!BUCKETS.includes(bucket)) return Response.json({ error: "Unknown bucket." }, { status: 400 });
  const start = Date.now();
  let keys: string[];
  try { keys = await allKeys(bucket); } catch (e) { return Response.json({ error: `Couldn't list files: ${(e as Error).message}` }); }
  let i = Math.max(0, Number(q.get("offset")) || 0);
  const res = { copied: 0, already: 0, missing: 0, failed: 0 };
  while (i < keys.length && Date.now() - start < BUDGET_MS) {
    const batch = keys.slice(i, i + 8);
    const out = await Promise.all(batch.map((k) => copyToR2(bucket, k).catch(() => "failed" as const)));
    for (const o of out) res[o]++;
    i += batch.length;
  }
  return Response.json({ ...res, next: i, total: keys.length, done: i >= keys.length });
}
