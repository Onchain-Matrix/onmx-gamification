import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { createWorker } from "../src/index.js";
import { applyMigrations } from "./apply-migrations.js";
import { SCHEMA_SQL } from "./schema.sql.js";
import { seasonStartMs, seasonEndMs, POLICY, REJECT_REASONS, REJECT_CODES } from "../src/signals/policy.js";
import { toChecksumAddress, validateWalletAddress } from "../src/signals/wallet-collect.js";
import { PRIZE_SPLIT_USD } from "../src/signals/prize-claims.js";
import { FAQ_ENTRIES } from "../../src/faq-data.js";
import { handleFaq } from "../src/signals/faq-handlers.js";
import { SEASON1_TASKS, maxTaskPoints, utcDatesTouched, oncePointsTotal, dailyPointsMax } from "../../src/season1-tasks.js";
import MIGRATION_0006 from "../migrations/0006_season1_support.sql?raw";
import WRANGLER from "../wrangler.jsonc?raw";

const ORIGIN = "https://onchain-matrix.github.io";
const ADMIN = "test-admin-token-0123456789abcdef";
const worker = createWorker();
const START_MS = seasonStartMs();
const END_MS = seasonEndMs();
let seq = 0;
const sid = () => String(1700000000000000000n + BigInt(++seq) * 104729n);
const extra = {};
const envAt = (ms) => Object.assign(Object.create(env), extra, { nowMs: () => ms });
async function call(path, { method = "GET", body, headers = {}, nowMs = START_MS + 3600_000 } = {}) {
  const h = { Origin: ORIGIN, ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  const req = new Request("https://onmx-gamification-claims.onmx.workers.dev" + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, envAt(nowMs), ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const preview = { "X-Admin-Preview": ADMIN };
const admin = { Authorization: "Bearer " + ADMIN };
const OM = () => `https://x.com/Onchain_Matrix/status/${sid()}`;
const register = (handle, ref) => call("/v1/signals/register", { method: "POST", body: { handle, ref }, headers: preview });
const sub = (key, body, nowMs) => call("/v1/signals", { method: "POST", headers: { ...preview, "X-Player-Key": key }, body, nowMs });
const approve = (id, nowMs) => call(`/v1/admin/signals/${id}/approve`, { method: "POST", headers: admin, body: { tier: "accepted" }, nowMs });
const reject = (id, code) => call(`/v1/admin/signals/${id}/reject`, { method: "POST", headers: admin, body: { code } });

beforeAll(async () => { await applyMigrations(env.DB); });
afterEach(() => { for (const k of Object.keys(extra)) delete extra[k]; });

describe("Season 1 window Dec 4 → Dec 25 12:00 PM ET", () => {
  it("Worker policy + wrangler vars use 2026-12-04T17:00Z → 2026-12-25T17:00Z (21 days, 22 UTC dates)", () => {
    expect(START_MS).toBe(Date.parse("2026-12-04T17:00:00Z"));
    expect(END_MS).toBe(Date.parse("2026-12-25T17:00:00Z"));
    expect(POLICY.lifetimeStart).toBe("2026-12-04T12:00:00-05:00");
    expect((END_MS - START_MS) / 864e5).toBe(21);
    expect(utcDatesTouched(START_MS, END_MS)).toBe(22);
    expect(WRANGLER).toContain('"SEASON_START_ISO": "2026-12-04T12:00:00-05:00"');
    expect(WRANGLER).toContain('"SEASON_END_ISO": "2026-12-25T12:00:00-05:00"');
    expect(WRANGLER).toContain('"PRODUCTION_GRANTS_ENABLED": "0"');
    expect(WRANGLER).toContain('"WALLET_COLLECTION_ENABLED": "0"');
    expect(WRANGLER).toContain('"AI_REVIEW_MODE": "off"');
    expect(WRANGLER).toContain('"AI_AUTO_APPROVE": "0"');
    expect(WRANGLER).not.toMatch(/2026-12-02|2026-12-23/);
  });
  it("task ceiling math: 98 once + 81/day ⇒ 1,799 (21 days) / 1,880 (22 UTC days)", () => {
    expect(SEASON1_TASKS.length).toBe(12);
    expect(oncePointsTotal()).toBe(98);
    expect(dailyPointsMax()).toBe(81);
    expect(maxTaskPoints(21)).toBe(1799);
    expect(maxTaskPoints(22)).toBe(1880);
  });
});

describe("Season 1 per-task caps (Worker)", () => {
  it("once per season: second claim refused while pending/approved; a rejected claim frees the slot", async () => {
    const p = await register("cap_once");
    const k = p.json.playerKey;
    const own = () => `https://x.com/cap_once/status/${sid()}`;
    const m1 = await sub(k, { type: "meme", signalUrl: own() });
    expect(m1.status).toBe(200);
    const m2 = await sub(k, { type: "meme", signalUrl: own() }, START_MS + 5 * 864e5);
    expect(m2.status).toBe(409);
    expect(m2.json).toMatchObject({ error: "task_cap_reached", cap: "once", rejectCode: "cap_or_duplicate" });
    expect((await reject(m1.json.id, "off_topic_or_unverified")).status).toBe(200);
    expect((await sub(k, { type: "meme", signalUrl: own() }, START_MS + 6 * 864e5)).status).toBe(200);
    // bio tag / follow: no links, once each
    expect((await sub(k, { type: "bio_tag" })).status).toBe(200);
    expect((await sub(k, { type: "bio_tag" }, START_MS + 2 * 864e5)).json.error).toBe("task_cap_reached");
    expect((await sub(k, { type: "follow_om" })).status).toBe(200);
    expect((await sub(k, { type: "follow_om" })).json.error).toBe("task_cap_reached");
  });

  it("1/day per UTC day: the cap resets at 00:00 UTC (7:00 PM ET), not at noon ET", async () => {
    const p = await register("cap_daily");
    const k = p.json.playerKey;
    const own = () => `https://x.com/cap_daily/status/${sid()}`;
    const d1 = Date.parse("2026-12-05T23:59:00Z");
    expect((await sub(k, { type: "orig_post", signalUrl: own() }, d1)).status).toBe(200);
    const again = await sub(k, { type: "orig_post", signalUrl: own() }, d1 + 30_000);
    expect(again.status).toBe(409);
    expect(again.json).toMatchObject({ error: "task_cap_reached", cap: "1/day" });
    expect((await sub(k, { type: "orig_post", signalUrl: own() }, Date.parse("2026-12-06T00:00:30Z"))).status).toBe(200);
    // like / repost / quote / reply / translate on the same OM post the same day are different tasks ⇒ all allowed
    const post = OM();
    const t = Date.parse("2026-12-07T15:00:00Z");
    for (const b of [{ type: "like_om" }, { type: "repost_om" }, { type: "quote_om", signalUrl: own(), targetUrl: post },
      { type: "reply_om", signalUrl: own(), targetUrl: post }, { type: "translate_post", signalUrl: own(), targetUrl: post }]) {
      const r = await sub(k, b, t);
      expect([b.type, r.status]).toEqual([b.type, 200]);
    }
    expect((await sub(k, { type: "like_om" }, t)).json.error).toBe("task_cap_reached");
    // account-verified: the next UTC day a new like claim is allowed again (no link, so no duplicate_target)
    expect((await sub(k, { type: "like_om" }, t + 864e5)).status).toBe(200);
  });

  it("reply_non_om: 2 per UTC day on different accounts; OM posts don't qualify", async () => {
    const p = await register("cap_reply");
    const k = p.json.playerKey;
    const own = () => `https://x.com/cap_reply/status/${sid()}`;
    const t = Date.parse("2026-12-10T12:00:00Z");
    expect((await sub(k, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/acct_a/status/${sid()}` }, t)).status).toBe(200);
    const same = await sub(k, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/ACCT_A/status/${sid()}` }, t);
    expect(same.json.error).toBe("target_daily_limit");
    expect((await sub(k, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/acct_b/status/${sid()}` }, t)).status).toBe(200);
    const third = await sub(k, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/acct_c/status/${sid()}` }, t);
    expect(third.json).toMatchObject({ error: "task_cap_reached", cap: "2/day", limit: 2 });
    expect((await sub(k, { type: "reply_non_om", signalUrl: own(), targetUrl: OM() }, t + 864e5)).json.error).toBe("target_is_om");
  });

  it("approval re-checks the cap (approved rows only): a second pending row for the same day can't be approved", async () => {
    const p = await register("cap_approve");
    const day = "2026-12-08";
    const at = "2026-12-08T13:00:00.000Z";
    const ids = ["c".repeat(31) + "1", "c".repeat(31) + "2"];
    for (const id of ids) {
      await env.DB.prepare(`INSERT INTO signals (id, player_id, season, signal_type, signal_url, signal_key, topic, onmx_mentioned, why, status, submitted_at, submitted_day, preview)
        VALUES (?, ?, 1, 'orig_post', ?, ?, 'other', 0, 'Original ONMX post', 'pending', ?, ?, 1)`).bind(id, p.json.playerId, `https://x.com/cap_approve/status/${sid()}`, sid(), at, day).run();
    }
    const a1 = await approve(ids[0]);
    expect([a1.status, a1.json.baseCredits]).toEqual([200, 15]);
    const a2 = await approve(ids[1]);
    expect(a2.status).toBe(409);
    expect(a2.json.error).toBe("task_cap_reached");
    const row = await env.DB.prepare(`SELECT status FROM signals WHERE id = ?`).bind(ids[1]).first();
    expect(row.status).toBe("pending");
    const led = await env.DB.prepare(`SELECT COALESCE(SUM(credits),0) AS c FROM credit_ledger WHERE player_id = ?`).bind(p.json.playerId).first();
    expect(led.c).toBe(15);
  });

  it("a max-effort player is capped at 98 + 81 per UTC day; approved points match the ceiling", async () => {
    const p = await register("cap_max");
    const k = p.json.playerKey;
    const own = () => `https://x.com/cap_max/status/${sid()}`;
    const dayBodies = () => [
      { type: "orig_post", signalUrl: own() }, { type: "quote_om", signalUrl: own(), targetUrl: OM() }, { type: "reply_om", signalUrl: own(), targetUrl: OM() },
      { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/m_a${seq}/status/${sid()}` }, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/m_b${seq}/status/${sid()}` },
      { type: "like_om" }, { type: "repost_om" }, { type: "translate_post", signalUrl: own(), targetUrl: OM() },
    ];
    const once = [{ type: "pin_post" }, { type: "bio_tag" }, { type: "meme", signalUrl: own() }, { type: "follow_om" }, { type: "thread", signalUrl: own() }];
    const ids = [];
    const days = 3;
    for (let d = 0; d < days; d++) {
      const t = START_MS + d * 864e5 + 1000;
      for (const b of [...(d === 0 ? once : []), ...dayBodies(), { type: "like_om" }]) {
        const r = await sub(k, b, t);
        if (r.status === 200) ids.push(r.json.id);
      }
    }
    for (const id of ids) expect((await approve(id, END_MS - 1)).status).toBe(200);
    const led = await env.DB.prepare(`SELECT COALESCE(SUM(credits),0) AS c FROM credit_ledger WHERE player_id = ? AND kind = 'signal'`).bind(p.json.playerId).first();
    expect(led.c).toBe(maxTaskPoints(days)); // 98 + 3 × 81 = 341 (the extra like each day was refused)
  });
});

describe("account-verified tasks (no link) + no referee note", () => {
  const ACCOUNT_TASKS = ["bio_tag", "pin_post", "follow_om", "like_om", "repost_om"];
  const LINK_TASKS = ["meme", "orig_post", "thread", "quote_om", "reply_om", "reply_non_om", "translate_post"];
  it("task table: requiresLink false on the 5 account-verified tasks, true on the 7 post tasks", () => {
    for (const id of ACCOUNT_TASKS) expect([id, SEASON1_TASKS.find((t) => t.id === id).requiresLink]).toEqual([id, false]);
    for (const id of LINK_TASKS) expect([id, SEASON1_TASKS.find((t) => t.id === id).requiresLink]).toEqual([id, true]);
  });
  it("omitted/empty/null signalUrl + omitted why succeed; why is stored as an empty string; signal_key / signal_url stay NULL", async () => {
    const p = await register("acct_one");
    const k = p.json.playerKey;
    const forms = [{}, { signalUrl: "" }, { signalUrl: null, targetUrl: null, why: "" }, { why: "   " }, { signalUrl: "garbage", targetUrl: "garbage" }];
    for (let i = 0; i < ACCOUNT_TASKS.length; i++) {
      const type = ACCOUNT_TASKS[i];
      const r = await sub(k, { type, ...forms[i] });
      expect([type, r.status, r.json.error]).toEqual([type, 200, undefined]);
      const row = await env.DB.prepare(`SELECT signal_url, signal_key, target_url, target_key, why FROM signals WHERE id = ?`).bind(r.json.id).first();
      expect(row).toEqual({ signal_url: null, signal_key: null, target_url: null, target_key: null, why: "" });
    }
  });
  it("many players can claim the same account-verified task (no UNIQUE collision); per-player once / 1-per-day caps still hold", async () => {
    const keys = [];
    for (const h of ["acct_p1", "acct_p2", "acct_p3"]) keys.push((await register(h)).json.playerKey);
    const t = START_MS + 3600_000;
    for (const k of keys) for (const type of ACCOUNT_TASKS) expect([type, (await sub(k, { type }, t)).status]).toEqual([type, 200]);
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM signals WHERE signal_key IS NULL AND signal_type = 'bio_tag'`).first();
    expect(Number(n.n)).toBeGreaterThanOrEqual(3);
    for (const k of keys) {
      for (const type of ["bio_tag", "pin_post", "follow_om"]) { // once per season
        const r = await sub(k, { type }, t + 2 * 864e5);
        expect([type, r.status, r.json.error]).toEqual([type, 409, "task_cap_reached"]);
      }
      for (const type of ["like_om", "repost_om"]) { // 1/day: same UTC day refused, next UTC day allowed
        expect([type, (await sub(k, { type }, t + 60_000)).json.error]).toEqual([type, "task_cap_reached"]);
        expect([type, (await sub(k, { type }, t + 864e5)).status]).toEqual([type, 200]);
      }
    }
  });
  it("post-link tasks still need a link to the player's own post (clean 400), and reply_non_om still needs its target", async () => {
    const p = await register("acct_link");
    const k = p.json.playerKey;
    for (const type of ["meme", "orig_post", "thread", "quote_om", "reply_om", "reply_non_om", "translate_post"]) {
      for (const body of [{ type }, { type, signalUrl: "" }, { type, signalUrl: null }]) {
        const r = await sub(k, body);
        expect([type, r.status, r.json.error]).toEqual([type, 400, "invalid_signal_url"]);
      }
    }
    const r = await sub(k, { type: "reply_non_om", signalUrl: `https://x.com/acct_link/status/${sid()}` });
    expect([r.status, r.json.error]).toEqual([400, "target_required"]);
    expect((await sub(k, { type: "orig_post", signalUrl: `https://x.com/acct_link/status/${sid()}` })).status).toBe(200);
  });
  it("Worker handlers never require a note: validation default is an empty string", async () => {
    const { validateSubmission } = await import("../src/signals/policy.js");
    expect(validateSubmission({ type: "orig_post", signalUrl: "https://x.com/someone/status/1234567" }, "someone").value.why).toBe("");
    expect(validateSubmission({ type: "orig_post", signalUrl: "https://x.com/someone/status/1234567", why: "x".repeat(281) }, "someone").error).toBe("invalid_why");
  });
});

describe("0006_season1_support.sql", () => {
  it("is idempotent, creates the 4 tables, seeds 7 reject codes and the FAQ bank; runs after 0004 + 0005", async () => {
    expect(SCHEMA_SQL).toContain(MIGRATION_0006);
    expect(SCHEMA_SQL.indexOf("idx_signals_player_target_handle_day")).toBeGreaterThan(0); // 0005 is present…
    expect(SCHEMA_SQL.indexOf("idx_signals_player_target_handle_day")).toBeLessThan(SCHEMA_SQL.indexOf("CREATE TABLE IF NOT EXISTS wallet_submissions")); // …and 0006 runs after it
    for (const t of ["wallet_submissions", "prize_payouts", "faq_entries", "reject_reason_codes"]) {
      expect(MIGRATION_0006).toContain(`CREATE TABLE IF NOT EXISTS ${t}`);
      const r = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`).bind(t).first();
      expect(r && r.name).toBe(t);
    }
    expect(MIGRATION_0006).not.toMatch(/DROP |DELETE FROM|UPDATE signals|ALTER TABLE/i);
    // re-apply: no error, no duplicate rows
    const stmts = MIGRATION_0006.split("\n").map((l) => (l.trim().startsWith("--") ? "" : l)).join("\n").split(";").map((x) => x.trim()).filter(Boolean);
    for (const st of stmts) await env.DB.prepare(st).run();
    const codes = (await env.DB.prepare(`SELECT code, label, player_message FROM reject_reason_codes WHERE active = 1 ORDER BY sort_order`).all()).results;
    expect(codes.map((c) => c.code)).toEqual(["greeting_only", "emoji_only", "copied_line", "engagement_bait", "coordinated_duplicate", "off_topic_or_unverified", "cap_or_duplicate"]);
    expect(codes.map((c) => c.code)).toEqual(REJECT_CODES);
    expect(codes.map((c) => c.player_message)).toEqual(REJECT_REASONS.map((r) => r.playerMessage));
    const faq = await env.DB.prepare(`SELECT COUNT(*) AS n FROM faq_entries WHERE active = 1`).first();
    expect(faq.n).toBe(FAQ_ENTRIES.length);
    const cols = (await env.DB.prepare(`PRAGMA table_info(prize_payouts)`).all()).results.map((c) => c.name);
    expect(cols).toEqual(["id", "season", "rank", "player_id", "address", "amount_usd", "currency", "status", "owner_approved", "approved_by", "approved_at", "tx_hash", "created_at"]);
    const wcols = (await env.DB.prepare(`PRAGMA table_info(wallet_submissions)`).all()).results.map((c) => c.name);
    expect(wcols).toEqual(["id", "player_id", "address", "checksum_address", "method", "status", "created_at", "updated_at"]);
  });
  it("no copy-guardrail violations in the seed text (no TGE, no rate, no timelock)", () => {
    expect(MIGRATION_0006).not.toMatch(/\bTGE\b|timelock|conversion rate|\bF1\b/i);
  });
  it("GET /v1/reject-reasons lists the 7 codes with player messages", async () => {
    const r = await call("/v1/reject-reasons");
    expect(r.status).toBe(200);
    expect(r.json.reasons.length).toBe(7);
    expect(r.json.reasons[0]).toEqual({ code: "greeting_only", label: REJECT_REASONS[0].label, playerMessage: REJECT_REASONS[0].playerMessage });
  });
});

describe("wallet collection (gated OFF, EIP-55, after first approved action)", () => {
  it("EIP-55 checksum vectors", () => {
    for (const a of ["0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB", "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb"]) {
      expect(toChecksumAddress(a.toLowerCase())).toBe(a);
      expect(validateWalletAddress(a)).toMatchObject({ ok: true, checksumAddress: a, checksumVerified: true });
    }
    expect(validateWalletAddress("0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed").error).toBe("bad_checksum");
    expect(validateWalletAddress("0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed")).toMatchObject({ ok: true, checksumAddress: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", checksumVerified: false });
    expect(validateWalletAddress("0x123").error).toBe("invalid_address");
    expect(validateWalletAddress("0x" + "0".repeat(40)).error).toBe("invalid_address");
    expect(validateWalletAddress("5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed").error).toBe("invalid_address");
  });

  it("WALLET_COLLECTION_ENABLED=0 (default): submit is a clean 403, me says disabled; nothing stored", async () => {
    const p = await register("wal_off");
    const r = await call("/v1/wallet/submit", { method: "POST", headers: { ...preview, "X-Player-Key": p.json.playerKey }, body: { address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" } });
    expect(r.status).toBe(403);
    expect(r.json.error).toBe("wallet_collection_disabled");
    const me = await call("/v1/wallet/me", { headers: { ...preview, "X-Player-Key": p.json.playerKey } });
    expect(me.json).toMatchObject({ ok: true, enabled: false, wallet: null });
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM wallet_submissions WHERE player_id = ?`).bind(p.json.playerId).first()).n).toBe(0);
    const cfg = await call("/v1/config");
    expect(cfg.json.readiness.walletCollectionEnabled).toBe(false);
    expect(cfg.json.readiness.productionGrantsEnabled).toBe(false);
  });

  it("when enabled post-launch: needs >= 1 approved claim; checksum enforced; one active address per player; no address sharing", async () => {
    extra.WALLET_COLLECTION_ENABLED = "1";
    const p = await register("wal_on");
    const k = p.json.playerKey;
    const hdr = { ...preview, "X-Player-Key": k };
    const before = await call("/v1/wallet/submit", { method: "POST", headers: hdr, body: { address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" } });
    expect(before.status).toBe(403);
    expect(before.json.error).toBe("first_action_required");
    const s = await sub(k, { type: "follow_om" });
    expect((await approve(s.json.id)).status).toBe(200);
    const bad = await call("/v1/wallet/submit", { method: "POST", headers: hdr, body: { address: "0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed" } });
    expect(bad.json.error).toBe("bad_checksum");
    const ok = await call("/v1/wallet/submit", { method: "POST", headers: hdr, body: { address: "0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359", method: "manual" } });
    expect(ok.status).toBe(200);
    expect(ok.json.wallet).toMatchObject({ address: "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359", method: "manual", status: "active" });
    const wc = await call("/v1/wallet/submit", { method: "POST", headers: hdr, body: { address: "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb", method: "walletconnect" } });
    expect(wc.json.wallet.method).toBe("walletconnect");
    const rows = (await env.DB.prepare(`SELECT status FROM wallet_submissions WHERE player_id = ? ORDER BY created_at`).bind(p.json.playerId).all()).results.map((r) => r.status);
    expect(rows.sort()).toEqual(["active", "replaced"]);
    const me = await call("/v1/wallet/me", { headers: hdr });
    expect(me.json).toMatchObject({ enabled: true, eligible: true, wallet: { address: "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb" } });
    // another player can't reuse that address
    const q = await register("wal_on2");
    const s2 = await sub(q.json.playerKey, { type: "follow_om" });
    await approve(s2.json.id);
    const dup = await call("/v1/wallet/submit", { method: "POST", headers: { ...preview, "X-Player-Key": q.json.playerKey }, body: { address: "0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb" } });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("address_in_use");
  });
});

describe("prize payouts ($300 / $200 / $100 BNB) — manual owner approval, never automatic", () => {
  it("queue is admin-only; approve + mark-paid refused while PRODUCTION_GRANTS_ENABLED=0", async () => {
    expect(PRIZE_SPLIT_USD).toEqual({ 1: 300, 2: 200, 3: 100 });
    const p = await register("prize_one");
    expect((await call("/v1/admin/prizes")).status).toBe(401);
    const q = await call("/v1/admin/prizes/queue", { method: "POST", headers: admin, body: { season: 1, rank: 1, playerId: p.json.playerId, address: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" } });
    expect(q.status).toBe(200);
    expect(q.json.payout).toMatchObject({ rank: 1, amountUsd: 300, currency: "BNB", status: "queued", ownerApproved: false, address: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", txHash: null });
    expect((await call("/v1/admin/prizes/queue", { method: "POST", headers: admin, body: { season: 1, rank: 1, playerId: p.json.playerId, address: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" } })).json.error).toBe("rank_already_queued");
    expect((await call("/v1/admin/prizes/queue", { method: "POST", headers: admin, body: { season: 1, rank: 4, playerId: p.json.playerId, address: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed" } })).json.error).toBe("invalid_rank");
    const ap = await call(`/v1/admin/prizes/${q.json.payout.id}/approve`, { method: "POST", headers: admin, body: { approvedBy: "owner", confirm: "APPROVE" } });
    expect(ap.status).toBe(403);
    expect(ap.json.error).toBe("grants_disabled");
    const mp = await call(`/v1/admin/prizes/${q.json.payout.id}/mark-paid`, { method: "POST", headers: admin, body: { txHash: "0x" + "a".repeat(64) } });
    expect(mp.status).toBe(403);
    const list = await call("/v1/admin/prizes?season=1", { headers: admin });
    expect(list.json).toMatchObject({ grantsEnabled: false, autoTransfer: false });
    expect(list.json.payouts[0]).toMatchObject({ status: "queued", ownerApproved: false });
  });
  it("with grants on (future, owner switch): explicit confirm + approver required; tx hash recorded only after owner approval", async () => {
    extra.PRODUCTION_GRANTS_ENABLED = "1";
    const p = await register("prize_two");
    const q = await call("/v1/admin/prizes/queue", { method: "POST", headers: admin, body: { season: 1, rank: 2, playerId: p.json.playerId, address: "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359" } });
    const id = q.json.payout.id;
    expect((await call(`/v1/admin/prizes/${id}/mark-paid`, { method: "POST", headers: admin, body: { txHash: "0x" + "b".repeat(64) } })).json.error).toBe("not_owner_approved");
    expect((await call(`/v1/admin/prizes/${id}/approve`, { method: "POST", headers: admin, body: { approvedBy: "owner" } })).json.error).toBe("confirm_required");
    const ap = await call(`/v1/admin/prizes/${id}/approve`, { method: "POST", headers: admin, body: { approvedBy: "owner", confirm: "APPROVE" } });
    expect(ap.json).toMatchObject({ ok: true, status: "approved_manual_send", autoTransfer: false });
    const mp = await call(`/v1/admin/prizes/${id}/mark-paid`, { method: "POST", headers: admin, body: { txHash: "0x" + "B".repeat(64) } });
    expect(mp.json.status).toBe("paid");
    const row = await env.DB.prepare(`SELECT owner_approved, approved_by, tx_hash, amount_usd FROM prize_payouts WHERE id = ?`).bind(id).first();
    expect(row).toEqual({ owner_approved: 1, approved_by: "owner", tx_hash: "0x" + "b".repeat(64), amount_usd: 200 });
  });
});

describe("FAQ search", () => {
  it("GET /v1/faq searches faq_entries (D1) and returns matches; empty query lists all", async () => {
    const all = await call("/v1/faq");
    expect(all.json).toMatchObject({ ok: true, source: "d1", count: FAQ_ENTRIES.length });
    const w = await call("/v1/faq?q=wallet");
    expect(w.json.results[0].id).toBe("wallet");
    const c = await call("/v1/faq?q=" + encodeURIComponent("100 points credit"));
    expect(c.json.results.map((x) => x.id)).toContain("points_credits");
    const none = await call("/v1/faq?q=zzzznotthere");
    expect(none.json.count).toBe(0);
    for (const e of all.json.results) expect(e.answer).not.toMatch(/\bTGE\b|timelock/i);
  });
  it("falls back to the static FAQ (src/faq-data.js) when the table is missing", async () => {
    const broken = { DB: { prepare: () => ({ all: async () => { throw new Error("no such table: faq_entries"); } }) } };
    const [st, body] = await handleFaq(broken, new URL("https://x/v1/faq?q=prize"));
    expect(st).toBe(200);
    expect(body.source).toBe("static");
    expect(body.results[0].id).toBe("prize");
  });
});
