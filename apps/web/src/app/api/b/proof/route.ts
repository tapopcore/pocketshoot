import { publicHandler, json } from "@/lib/api";
import { admin } from "@/lib/supabase";

export const runtime = "nodejs";
export const revalidate = 600;

/** Real numbers for the landing page. A count shows only once it is large enough to mean something. */
const MIN_PHOTOS = 300;
const MIN_PARENTS = 100;

export const GET = publicHandler(async () => {
  const db = admin();
  const [photos, parents, reviews] = await Promise.all([
    db.from("baby_photos").select("id", { count: "exact", head: true }).eq("status", "done"),
    db.from("baby_profiles").select("organization_id", { count: "exact", head: true }),
    db.from("baby_reviews").select("name,city,baby_age,rating,body,photo_set").eq("approved", true).not("name", "is", null).or("can_show.eq.true,source.neq.app").order("created_at", { ascending: false }).limit(12),
  ]);
  const list = reviews.data ?? [];
  const p = photos.count ?? 0, k = parents.count ?? 0;
  const res = json({
    photos: p >= MIN_PHOTOS ? p : null,
    parents: k >= MIN_PARENTS ? k : null,
    reviews: list,
    rating: list.length >= 5 ? Math.round((list.reduce((a, r) => a + r.rating, 0) / list.length) * 10) / 10 : null,
  });
  res.headers.set("Cache-Control", "public, s-maxage=600, stale-while-revalidate=3600");
  return res;
});
