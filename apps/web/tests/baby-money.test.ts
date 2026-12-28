/** Baby Shoot: money and clean-up paths, run against a small in-memory stand-in for the database. */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ t: {} as Record<string, Record<string, unknown>[]>, rpc: [] as { fn: string; a: Record<string, unknown> }[], failGrant: 0, removed: [] as string[], onEdit: null as null | (() => void), capture: 0 }));

function q(table: string) {
  const rows = () => (h.t[table] ??= []);
  const f: ((r: Row) => boolean)[] = [];
  let op = "select", patch: Row | Row[] = {}, one = false, head = false, returning = false;
  const run = () => {
    const hit = rows().filter((r) => f.every((x) => x(r)));
    let out: Row[] = hit;
    if (op === "update") hit.forEach((r) => Object.assign(r, patch));
    if (op === "delete") h.t[table] = rows().filter((r) => !hit.includes(r));
    if (op === "insert") { out = (Array.isArray(patch) ? patch : [patch]).map((p) => ({ id: `${table}-${rows().length + Math.random()}`, ...p })); rows().push(...out); }
    if (head) return { count: hit.length, data: null, error: null };
    const copy = out.map((r) => ({ ...r }));
    if (op !== "select" && !returning) return { data: null, error: null };
    return { data: one ? copy[0] ?? null : copy, error: null, count: copy.length };
  };
  const b: Record<string, unknown> = {
    select: (_c?: string, o?: { head?: boolean }) => { returning = true; head = !!o?.head; return b; },
    update: (p: Row) => { op = "update"; patch = p; return b; }, insert: (p: Row) => { op = "insert"; patch = p; return b; },
    upsert: (p: Row) => { op = "insert"; patch = p; return b; }, delete: () => { op = "delete"; return b; },
    eq: (k: string, v: unknown) => { f.push((r) => r[k] === v); return b; }, neq: (k: string, v: unknown) => { f.push((r) => r[k] !== v); return b; },
    in: (k: string, v: unknown[]) => { f.push((r) => v.includes(r[k])); return b; }, lt: (k: string, v: string) => { f.push((r) => String(r[k]) < v); return b; },
    gte: () => b, order: () => b, limit: () => b, not: () => b, is: () => b,
    single: () => { one = true; return b; }, maybeSingle: () => { one = true; return b; },
    then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
  };
  return b;
}
vi.mock("@/lib/supabase", () => ({ admin: () => ({ from: q, rpc: async (fn: string, a: Row) => { h.rpc.push({ fn, a }); if (fn === "grant_credits" && h.failGrant-- > 0) return { data: null, error: { message: "db down" } }; return { data: fn === "next_invoice_seq" ? 1 : true, error: null }; } }), userClient: vi.fn() }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ seller: { invoicePrefix: "PS", legalName: "X", tradeName: "X", gstin: "", address: "", stateCode: "07", email: "", phone: "", gstRatePercent: 18, sacCode: "1" }, credit_policy: { paidExpiryMonths: 12, promoExpiryDays: 30 } }) }));
vi.mock("@/lib/storage", async () => { const sharp = (await import("sharp")).default; const img = await sharp({ create: { width: 20, height: 20, channels: 3, background: "#ccc" } }).jpeg().toBuffer(); return { getObject: async () => img, putObject: async () => {}, removeObjects: async (_b: string, k: string[]) => { h.removed.push(...k); }, listR2Prefix: async () => [] }; });
vi.mock("@/lib/llm", async () => { const sharp = (await import("sharp")).default; const b64 = (await sharp({ create: { width: 20, height: 20, channels: 3, background: "#ccc" } }).png().toBuffer()).toString("base64"); return { openai: () => ({ images: { edit: async () => { h.onEdit?.(); return { data: [{ b64_json: b64 }] }; } } }) }; });
vi.mock("@/lib/env", () => ({ env: { openaiKey: "k", encryptionKey: "e", razorpayKeyId: "a", razorpayKeySecret: "b", razorpayWebhookSecret: "whsec", platformAdminEmails: [] }, integrations: { razorpay: true } }));

import { markOrderPaid } from "@/lib/billing";
import { freePhotoKey, makePhoto, recoverShoots } from "@/lib/baby/service";
import { POST as webhook } from "@/app/api/webhooks/razorpay/route";
import { hmacHex } from "@/lib/crypto";

const pay = { gateway: "razorpay", paymentId: "pay_1", amountMinor: 69900 };
const order = (o: Row = {}) => ({ id: "o1", organization_id: "org", status: "pending", total_minor: 69900, credits: 6, bonus_credits: 0, channel: "baby", gateway: "razorpay", pack_snapshot: { code: "baby_6", name: "6" }, tax: {}, organizations: { name: "A" }, ...o });
const grants = () => h.rpc.filter((r) => r.fn === "grant_credits").length;
const old = () => new Date(Date.now() - 10 * 60_000).toISOString();
beforeEach(() => { h.t = {}; h.rpc = []; h.failGrant = 0; h.removed = []; h.onEdit = null; });

describe("paying", () => {
  it("adds the photos on the next message when the first grant failed", async () => {
    h.t.orders = [order()]; h.failGrant = 1;
    await expect(markOrderPaid("o1", pay)).rejects.toThrow("grant failed");
    await expect(markOrderPaid("o1", pay)).resolves.toEqual({ alreadyPaid: true });
    expect(grants()).toBe(2);
    expect(new Set(h.rpc.filter((r) => r.fn === "grant_credits").map((r) => r.a.p_idempotency_key)).size).toBe(1);
  });
  it("never turns a refunded order back into a paid one", async () => {
    h.t.orders = [order({ status: "refunded" })];
    await markOrderPaid("o1", pay);
    expect(h.t.orders[0].status).toBe("refunded"); expect(grants()).toBe(0);
  });
  it("rejects a payment of the wrong amount", async () => {
    h.t.orders = [order()];
    await expect(markOrderPaid("o1", { ...pay, amountMinor: 100 })).rejects.toThrow("doesn't match"); expect(grants()).toBe(0);
  });
});

describe("refund messages", () => {
  const send = (back: number, sig?: string) => { const raw = JSON.stringify({ event: "refund.processed", payload: { refund: { entity: { id: "r", payment_id: "pay_1", amount: back } }, payment: { entity: { id: "pay_1", order_id: "x", amount: 69900, status: "captured", amount_refunded: back } } } }); return webhook(new Request("https://x/", { method: "POST", body: raw, headers: { "x-razorpay-signature": sig ?? hmacHex("whsec", raw), "x-razorpay-event-id": `e${back}` } }), { params: Promise.resolve({}) }); };
  beforeEach(() => { h.t.orders = [order({ status: "paid" })]; h.t.payments = [{ order_id: "o1", gateway: "razorpay", gateway_payment_id: "pay_1", amount_minor: 69900 }]; });
  it("keeps the rest of the shoot when one photo is refunded", async () => { expect((await send(11700)).status).toBe(200); expect(h.t.orders[0].status).toBe("paid"); });
  it("closes the order on a full refund", async () => { await send(69900); expect(h.t.orders[0].status).toBe("refunded"); expect(h.rpc.some((r) => r.fn === "chargeback_order")).toBe(true); });
  it("ignores a message with a forged signature", async () => { expect((await send(69900, "0".repeat(64))).status).toBe(400); expect(h.t.orders[0].status).toBe("paid"); });
});

describe("photos", () => {
  const photo = (o: Row = {}) => ({ id: "p1", shoot_id: "s1", organization_id: "org", idx: 0, theme_id: "krishna", moment: 0, status: "queued", storage_key: null, first_key: null, remade: false, attempts: 0, created_at: old(), ...o });
  const refs = [Buffer.from("x")];
  it("removes the new file when the photo was deleted while being made", async () => {
    h.t.baby_photos = [photo()]; h.onEdit = () => { h.t.baby_photos[0].status = "deleted"; };
    await makePhoto("p1", refs, "4:5");
    expect(h.t.baby_photos[0].status).toBe("deleted"); expect(h.removed).toEqual(["baby/org/s1/0.jpg"]);
  });
  it("gives only one free remake", async () => {
    h.t.baby_photos = [photo({ status: "done", storage_key: "a.jpg", remade: true })]; let made = 0; h.onEdit = () => { made++; };
    await makePhoto("p1", refs, "4:5", { remake: true }); expect(made).toBe(0);
  });
  it("puts a stopped remake back to its finished photo, with no refund", async () => {
    h.t.baby_photos = [photo({ status: "running", storage_key: "a.jpg", started_at: old() })]; h.t.baby_shoots = [{ id: "s1", status: "done" }];
    expect(await recoverShoots()).toEqual([]); expect(h.t.baby_photos[0].status).toBe("done"); expect(grants()).toBe(0);
  });
  it("restarts a stopped photo, then fails and refunds it once it keeps stopping", async () => {
    h.t.baby_photos = [photo({ status: "running", started_at: old() })]; h.t.baby_shoots = [{ id: "s1", status: "running", organization_id: "org", ref_ids: [] }];
    expect(await recoverShoots()).toEqual(["s1"]); expect(h.t.baby_photos[0]).toMatchObject({ status: "queued", attempts: 1 });
    Object.assign(h.t.baby_photos[0], { status: "running", started_at: old(), attempts: 2 });
    expect(await recoverShoots()).toEqual([]); expect(h.t.baby_photos[0].status).toBe("failed"); expect(grants()).toBe(1); expect(h.t.baby_shoots[0].status).toBe("done");
  });
  it("leaves a shoot alone while another run is working on it", async () => {
    h.t.baby_photos = [photo(), photo({ id: "p2", status: "running", started_at: new Date().toISOString() })];
    expect(await recoverShoots()).toEqual([]);
  });
});

it("keeps no readable email in the free photo list, and still recognises the same person", () => {
  const k = freePhotoKey("email:t@example.com");
  expect(k).toMatch(/^h1:[0-9a-f]{64}$/); expect(k).not.toContain("example"); expect(freePhotoKey("email:t@example.com")).toBe(k); expect(freePhotoKey("email:u@example.com")).not.toBe(k);
});
