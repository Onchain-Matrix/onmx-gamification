import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { createWorker } from "../src/index.js";
import { applyMigrations } from "./apply-migrations.js";
import { POINTS_TASKS_POLICY, validateSubmission, parseStatusUrl, signalBaseCredits, signalBonusCredits, SIGNAL_POLICY, REFERRAL_POLICY, referralL1Points, referralL2Points, capReferralGrant, currentTimeMs, isSeasonStarted, seasonStartMs, seasonEndMs, POLICY, toInstantMs } from "../src/signals/policy.js";
import { depositPoints } from "../../src/points-tasks.js";
import { grantReferralShares } from "../src/signals/handlers.js";


const ORIGIN = "https://onchain-matrix.github.io";
const ADMIN = "test-admin-token-0123456789abcdef";
const worker = createWorker();
let seq = 0;
const sid = () => String(1900000000000000000n + BigInt(++seq) * 7919n);

// Injectable clock. Default to the season start so existing approval tests still grant points
// (wall-clock now is before launch). Production uses Date.now() via currentTimeMs().
const START_MS = seasonStartMs();
const END_MS = seasonEndMs();
const clock = { nowMs: START_MS };

const envExtra = {}; // per-test env overrides (e.g. WALLET_COLLECTION_ENABLED)
function envAt(ms = clock.nowMs) {
  return Object.assign(Object.create(env), envExtra, { nowMs: () => ms });
}

async function call(path, { method = "GET", body, headers = {}, nowMs } = {}) {
  const h = { Origin: ORIGIN, ...headers };
  if (body !== undefined) h["Content-Type"] = "application/json";
  const req = new Request("https://onmx-gamification-claims.onmx.workers.dev" + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const ctx = createExecutionContext();
  const res = await worker.fetch(req, envAt(nowMs ?? clock.nowMs), ctx);
  await waitOnExecutionContext(ctx);
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, headers: res.headers };
}
const preview = { "X-Admin-Preview": ADMIN };
const admin = { Authorization: "Bearer " + ADMIN };
async function register(handle, ref, extra = {}) {
  return call("/v1/signals/register", { method: "POST", body: { handle, ref }, headers: { ...preview, ...extra } });
}
// Season 1 caps are per UTC day, so by default each submission for a player lands on the next season day
// (START + n days, n = 0..19) while the clock sits at START. Pass `at` to pin the submission time (same-day cap tests).
const dayCounter = new Map();
function submitTime(key) {
  if (clock.nowMs !== START_MS) return clock.nowMs;
  const n = dayCounter.get(key) || 0;
  dayCounter.set(key, n + 1);
  return START_MS + (n % 20) * 864e5;
}
async function submit(key, handle, over = {}, at = null) {
  return call("/v1/signals", { method: "POST", headers: { ...preview, "X-Player-Key": key }, nowMs: at ?? submitTime(key), body: {
    type: "reply_non_om", topic: "rwa", why: "Thread on RWA allocation; added a treasury allocation question.",
    signalUrl: `https://x.com/${handle}/status/${sid()}`, targetUrl: `https://x.com/target_${seq + 1}/status/${sid()}`, onmxMentioned: true, ...over } });
}
const OM = (id = sid()) => `https://x.com/Onchain_Matrix/status/${id}`;
let legacySeq = 0;
/** Insert a points-tasks-v1 "reply" row still pending at cutover (legacy type: 10 + target engagement +25). */
async function insertLegacyReply(playerId, handle) {
  const id = (++legacySeq).toString(16).padStart(8, "0") + "b".repeat(24);
  await env.DB.prepare(`INSERT INTO signals (id, player_id, season, signal_type, signal_url, signal_key, target_url, target_key, target_handle, topic, onmx_mentioned, why, status, submitted_at, submitted_day, preview)
    VALUES (?, ?, 1, 'reply', ?, ?, ?, ?, ?, 'rwa', 1, 'Legacy points-tasks-v1 reply.', 'pending', ?, ?, 1)`)
    .bind(id, playerId, `https://x.com/${handle}/status/${sid()}`, sid(), `https://x.com/legacy_t/status/${sid()}`, sid(), "legacy_t",
      new Date(START_MS).toISOString(), new Date(START_MS).toISOString().slice(0, 10)).run();
  return id;
}
const reject = (id, code, note) => call(`/v1/admin/signals/${id}/reject`, { method: "POST", headers: admin, body: { code, ...(note ? { note } : {}) } });
async function approve(id, tier = "accepted", outcomes = {}) {
  return call(`/v1/admin/signals/${id}/approve`, { method: "POST", headers: admin, body: { tier, outcomes } });
}
async function ledger(playerId) {
  return (await env.DB.prepare(`SELECT kind, credits, label FROM credit_ledger WHERE player_id = ? ORDER BY kind`).bind(playerId).all()).results;
}

beforeAll(async () => { await applyMigrations(env.DB); });

describe("signals policy (pure)", () => {
  it("season1-tasks-v1 table: 12 flat tasks at every tier; legacy reply keeps 10 + 25 bonus; legacy v1 rows keep v1; unknown = 0", () => {
    expect(SIGNAL_POLICY.version).toBe("signals-policy-v3");
    expect(SIGNAL_POLICY.types).toEqual(["pin_post", "bio_tag", "meme", "follow_om", "orig_post", "thread", "quote_om", "reply_om", "reply_non_om", "like_om", "repost_om", "translate_post"]);
    const pts = { pin_post: 25, bio_tag: 20, meme: 30, follow_om: 3, orig_post: 15, thread: 20, quote_om: 10, reply_om: 10, reply_non_om: 10, like_om: 3, repost_om: 8, translate_post: 15 };
    for (const t of ["accepted", "strong", "outstanding"]) {
      for (const [k, v] of Object.entries(pts)) expect(signalBaseCredits(k, t)).toBe(v);
      expect(signalBaseCredits("reply", t)).toBe(10); // legacy points-tasks-v1 reply
    }
    expect(signalBaseCredits("reply_non_om", "nope")).toBe(0);
    expect(signalBaseCredits("notifications", "accepted")).toBe(0);
    expect(signalBaseCredits("follow", "accepted")).toBe(0);
    expect(signalBonusCredits({ targetEngaged: true }, "reply")).toBe(25);
    expect(signalBonusCredits({ targetEngaged: true })).toBe(25); // type defaults to reply
    for (const k of Object.keys(pts)) expect(signalBonusCredits({ targetEngaged: true }, k)).toBe(0); // Season 1 tasks are flat
    expect(signalBonusCredits({ targetEngaged: "yes" }, "reply")).toBe(0);
    expect(signalBonusCredits({ kolReplied: true, introduction: true }, "reply")).toBe(0); // v1 flags don't pay on v2 rows
    // legacy v1 rows submitted before a cutover keep the v1 table
    expect(signalBaseCredits("standalone", "strong")).toBe(4);
    expect(signalBaseCredits("connect", "outstanding")).toBe(24);
    expect(signalBonusCredits({ kolReplied: true, kolFollowed: true, directInterest: true, introduction: true }, "quote")).toBe(25);
    expect(REFERRAL_POLICY.version).toBe("referral-pct-v1");
    expect(REFERRAL_POLICY.welcomeCredits).toBe(0);
    expect(REFERRAL_POLICY.capPointsPerSeason).toBe(250000);
    expect(REFERRAL_POLICY.l1Percent).toBe(5);
    expect(REFERRAL_POLICY.l2Percent).toBe(2.5);
    for (const [pts, l1, l2] of [[5, 0.25, 0.125], [3, 0.15, 0.075], [10, 0.5, 0.25], [20, 1, 0.5], [2, 0.1, 0.05], [0, 0, 0], [-4, 0, 0]]) {
      expect(referralL1Points(pts)).toBe(l1);
      expect(referralL2Points(pts)).toBe(l2);
    }
    expect(capReferralGrant(0.25, 0)).toBe(0.25);
    expect(capReferralGrant(0.25, 249999.9)).toBe(0.1);
    expect(capReferralGrant(0.25, 250000)).toBe(0);
    expect(capReferralGrant(0.25, 260000)).toBe(0);
  });
  it("season dates come from policy.js; start is inclusive; clock is injectable", () => {
    expect(POLICY.seasonStart).toBe("2026-12-04T12:00:00-05:00");
    expect(POLICY.seasonEnd).toBe("2026-12-25T12:00:00-05:00");
    expect(END_MS).toBe(Date.parse("2026-12-25T17:00:00Z"));
    expect(END_MS - START_MS).toBe(21 * 864e5);
    expect(START_MS).toBe(toInstantMs(POLICY.seasonStart));
    expect(START_MS).toBe(Date.parse("2026-12-04T17:00:00Z"));
    expect(isSeasonStarted(START_MS - 1)).toBe(false);
    expect(isSeasonStarted(START_MS)).toBe(true);
    expect(isSeasonStarted(START_MS + 1)).toBe(true);
    expect(isSeasonStarted(END_MS)).toBe(true); // no end-of-season grant block today
    const fake = { nowMs: () => START_MS - 1 };
    expect(currentTimeMs(fake)).toBe(START_MS - 1);
    expect(currentTimeMs({ NOW_MS: String(START_MS) })).toBe(START_MS);
  });
  it("URL validation per task: own-post links by the player; *_om targets must be OM posts; non-OM reply targets must not be", () => {
    expect(parseStatusUrl("https://twitter.com/Alice_1/status/123456789?s=20").url).toBe("https://x.com/Alice_1/status/123456789");
    expect(parseStatusUrl("https://x.com.evil.io/a/status/123456")).toBeNull();
    expect(parseStatusUrl("https://x.com/i/status/123456")).toBeNull();
    expect(parseStatusUrl("javascript:alert(1)")).toBeNull();
    const base = { type: "reply_non_om", topic: "bnb", why: "Useful thesis on BNB treasury allocation." };
    expect(validateSubmission({ ...base, signalUrl: "https://x.com/bob/status/111111", targetUrl: "https://x.com/cz_binance/status/222222" }, "alice").error).toBe("signal_not_by_player");
    expect(validateSubmission({ ...base, signalUrl: "https://x.com/alice/status/111111" }, "alice").error).toBe("target_required");
    expect(validateSubmission({ ...base, why: "x".repeat(281), signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/cz/status/2222222" }, "alice").error).toBe("invalid_why");
    expect(validateSubmission({ ...base, type: "zealy" }, "alice").error).toBe("invalid_type");
    // legacy types (v1 + points-tasks-v1 reply) can no longer be submitted
    for (const type of ["reply", "quote", "connect", "discover", "standalone", "notifications"]) {
      expect(validateSubmission({ ...base, type, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/cz/status/2222222" }, "alice").error).toBe("invalid_type");
    }
    const ok = validateSubmission({ ...base, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/CZ_Binance/status/2222222" }, "alice");
    expect(ok.ok).toBe(true);
    expect(ok.value.targetKey).toBe("reply_non_om:2222222"); // namespaced by task
    expect(ok.value.targetHandle).toBe("cz_binance");
    expect(validateSubmission({ ...base, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/Onchain_Matrix/status/2222222" }, "alice").error).toBe("target_is_om");
    expect(validateSubmission({ ...base, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/OndoFinance" }, "alice").error).toBe("invalid_target_url");
    expect(validateSubmission({ ...base, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/alice/status/2222222" }, "alice").error).toBe("target_is_self");
    // OM-target tasks
    for (const type of ["quote_om", "reply_om", "translate_post"]) {
      expect(validateSubmission({ type, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/cz/status/2222222" }, "alice").error).toBe("target_not_om");
      expect(validateSubmission({ type, targetUrl: "https://x.com/onchain_matrix/status/2222222" }, "alice").error).toBe("invalid_signal_url");
      expect(validateSubmission({ type, signalUrl: "https://x.com/alice/status/111111", targetUrl: "https://x.com/onchain_matrix/status/2222222" }, "alice").ok).toBe(true);
    }
    for (const type of ["pin_post", "like_om", "repost_om"]) {
      // account-verified: no link needed; any link sent is ignored (keys stay NULL)
      const v = validateSubmission({ type }, "alice");
      expect(v.ok).toBe(true);
      expect(v.value.signalKey).toBeNull();
      expect(v.value.targetKey).toBeNull();
      expect(v.value.targetUrl).toBeNull();
      expect(v.value.topic).toBe("other"); // topic + why optional for Season 1 tasks
      expect(v.value.why).toBe("");
      const w = validateSubmission({ type, signalUrl: "not a url", targetUrl: "https://x.com/Onchain_Matrix/status/2222222" }, "alice");
      expect(w.ok).toBe(true); expect(w.value.signalUrl).toBeNull(); expect(w.value.targetKey).toBeNull();
    }
    // own-post tasks without a target
    for (const type of ["meme", "orig_post", "thread"]) {
      expect(validateSubmission({ type }, "alice").error).toBe("invalid_signal_url");
      const v = validateSubmission({ type, signalUrl: "https://x.com/alice/status/111111" }, "alice");
      expect(v.ok).toBe(true);
      expect(v.value.targetKey).toBeNull();
    }
    // profile-checked tasks need no link at all
    for (const type of ["bio_tag", "follow_om"]) {
      const v = validateSubmission({ type }, "alice");
      expect(v.ok).toBe(true);
      expect(v.value.signalKey).toBeNull();
      expect(v.value.targetKey).toBeNull();
    }
    expect(validateSubmission({ type: "quote_om", signalUrl: "https://x.com/alice/status/2222222", targetUrl: "https://x.com/onchain_matrix/status/2222222" }, "alice").error).toBe("signal_equals_target");
  });
});

describe("signals API", () => {
  it("closed by default: player endpoints 503 without admin preview; /v1/config advertises signals.open=false", async () => {
    const r = await call("/v1/signals/register", { method: "POST", body: { handle: "nobody1" } });
    expect(r.status).toBe(503);
    expect(r.json.error).toBe("signals_not_open");
    const bad = await call("/v1/signals/register", { method: "POST", body: { handle: "nobody1" }, headers: { "X-Admin-Preview": "wrong-token" } });
    expect(bad.status).toBe(503);
    const cfg = await call("/v1/config");
    expect(cfg.status).toBe(200);
    expect(cfg.json.signals.open).toBe(false);
    expect(cfg.json.readiness).toBeTruthy(); // existing config keys still present
  });

  it("register → submit → pending; credits never self-awarded; dedupe + per-target + daily limit", async () => {
    const reg = await register("alice_sig");
    expect(reg.status).toBe(200);
    expect(reg.json.playerKey).toMatch(/^onmxp_/);
    expect(reg.json.refCode).toMatch(/^[A-Z0-9]{8}$/);
    const key = reg.json.playerKey;
    const dupReg = await register("ALICE_SIG");
    expect(dupReg.status).toBe(409);

    const D0 = START_MS + 3600_000;
    const s1 = await submit(key, "alice_sig", { credits: 999, status: "approved", tier: "outstanding" }, D0);
    expect(s1.status).toBe(200);
    expect(s1.json.status).toBe("pending");
    const me = await call("/v1/signals/me", { headers: { ...preview, "X-Player-Key": key } });
    expect(me.json.signals[0].status).toBe("pending");
    expect(me.json.credits.seasonSignal).toBe(0);
    expect((await ledger(reg.json.playerId)).length).toBe(0);

    const row = await env.DB.prepare(`SELECT signal_url, target_url FROM signals WHERE id = ?`).bind(s1.json.id).first();
    const dup = await call("/v1/signals", { method: "POST", headers: { ...preview, "X-Player-Key": key }, body: { type: "thread", topic: "rwa", why: "Same post resubmitted as a thread.", signalUrl: row.signal_url.replace("x.com", "twitter.com") } });
    expect(dup.status).toBe(409);
    expect(dup.json.error).toBe("duplicate_signal");
    const dupT = await submit(key, "alice_sig", { targetUrl: row.target_url }, D0 + 5 * 864e5);
    expect(dupT.status).toBe(409);
    expect(dupT.json.error).toBe("duplicate_target");

    // reply_non_om: one claim per target ACCOUNT per day (different post, same account)
    const sameAcct = await submit(key, "alice_sig", { targetUrl: row.target_url.replace(/status\/\d+/, "status/" + sid()) }, D0);
    expect(sameAcct.status).toBe(409);
    expect(sameAcct.json.error).toBe("target_daily_limit");
    // …the next UTC day the same account is fine again
    expect((await submit(key, "alice_sig", { targetUrl: row.target_url.replace(/status\/\d+/, "status/" + sid()) }, D0 + 864e5)).status).toBe(200);

    // A max-effort day: 5 once tasks + 8 daily slots = 13 claims (the daily submission cap); the 14th is refused.
    const day = await register("alice_day");
    const k2 = day.json.playerKey;
    const T = START_MS + 7 * 864e5 + 60_000;
    const own = () => `https://x.com/alice_day/status/${sid()}`;
    const bodies = [
      { type: "pin_post" }, { type: "bio_tag" }, { type: "meme", signalUrl: own() }, { type: "follow_om" },
      { type: "orig_post", signalUrl: own() }, { type: "thread", signalUrl: own() }, { type: "quote_om", signalUrl: own(), targetUrl: OM() },
      { type: "reply_om", signalUrl: own(), targetUrl: OM() }, { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/acct_one/status/${sid()}` },
      { type: "reply_non_om", signalUrl: own(), targetUrl: `https://x.com/acct_two/status/${sid()}` }, { type: "like_om" },
      { type: "repost_om", targetUrl: OM() }, { type: "translate_post", signalUrl: own(), targetUrl: OM() },
    ];
    expect(bodies.length).toBe(SIGNAL_POLICY.maxSubmissionsPerDay);
    for (const b of bodies) {
      const r = await call("/v1/signals", { method: "POST", headers: { ...preview, "X-Player-Key": k2 }, body: b, nowMs: T });
      expect([b.type, r.status, r.json.error]).toEqual([b.type, 200, undefined]);
    }
    const extra = await call("/v1/signals", { method: "POST", headers: { ...preview, "X-Player-Key": k2 }, body: { type: "like_om", targetUrl: OM() }, nowMs: T });
    expect(extra.status).toBe(429);
    expect(extra.json.error).toBe("daily_limit");

    const noKey = await call("/v1/signals", { method: "POST", headers: preview, body: {} });
    expect(noKey.status).toBe(401);
  });

  it("admin auth required; approve grants flat points; reject needs a standardized code and grants 0; legacy reply keeps its bonus", async () => {
    const reg = await register("bob_sig");
    const key = reg.json.playerKey;
    const a = await submit(key, "bob_sig");
    const b = await submit(key, "bob_sig", { type: "meme", targetUrl: "" });
    const c = await submit(key, "bob_sig", { type: "thread", targetUrl: "" });
    expect([a.status, b.status, c.status]).toEqual([200, 200, 200]);
    expect((await call("/v1/admin/signals")).status).toBe(401);
    expect((await call(`/v1/admin/signals/${a.json.id}/approve`, { method: "POST", headers: { Authorization: "Bearer nope" }, body: { tier: "strong" } })).status).toBe(401);

    const list = await call("/v1/admin/signals?status=pending", { headers: admin });
    expect(list.status).toBe(200);
    expect(list.json.signals.some((s) => s.id === a.json.id && s.handle === "@bob_sig")).toBe(true);

    const ap = await approve(a.json.id, "strong", { targetEngaged: true, impressions: 1200, repliesGenerated: 4, likes: 9 });
    expect(ap.status).toBe(200);
    expect(ap.json.baseCredits).toBe(10); // strong never multiplies
    expect(ap.json.bonusCredits).toBe(0); // Season 1 tasks are flat (no engagement bonus)
    expect((await approve(a.json.id, "strong")).status).toBe(409); // idempotent: no double grant

    expect((await call(`/v1/admin/signals/${b.json.id}/reject`, { method: "POST", headers: admin, body: {} })).status).toBe(400);
    const free = await call(`/v1/admin/signals/${b.json.id}/reject`, { method: "POST", headers: admin, body: { reason: "Generic mention, no contribution" } });
    expect(free.status).toBe(400);
    expect(free.json.error).toBe("invalid_reject_code");
    const rj = await reject(b.json.id, "copied_line", "same text as 3 other accounts");
    expect(rj.status).toBe(200);
    expect(rj.json.rejectCode).toBe("copied_line");
    expect(rj.json.rejectMessage).toMatch(/copy-pasted or templated/);

    const apc = await approve(c.json.id, "accepted", { targetEngaged: true });
    expect(apc.json.baseCredits).toBe(20);
    expect(apc.json.bonusCredits).toBe(0);

    // a points-tasks-v1 reply still pending at cutover keeps 10 + target engagement 25
    const lid = await insertLegacyReply(reg.json.playerId, "bob_sig");
    const apl = await approve(lid, "accepted", { targetEngaged: true });
    expect([apl.status, apl.json.baseCredits, apl.json.bonusCredits]).toEqual([200, 10, 25]);

    const l = await ledger(reg.json.playerId);
    expect(l.map((x) => [x.kind, x.credits]).sort()).toEqual([["signal", 10], ["signal", 10], ["signal", 20], ["signal_bonus", 25]]);
    expect(l[0].label).toContain("Matrix Signal");
    const me = await call("/v1/signals/me", { headers: { ...preview, "X-Player-Key": key } });
    expect(me.json.credits.seasonSignal).toBe(65);
    const rejRow = me.json.signals.find((s) => s.id === b.json.id);
    expect(rejRow.rejectReason).toBe("copied_line");
    expect(rejRow.rejectCode).toBe("copied_line");
    expect(rejRow.rejectMessage).toMatch(/Rewrite it in your own words/);
    const note = await env.DB.prepare(`SELECT reviewer_note FROM signals WHERE id = ?`).bind(b.json.id).first();
    expect(note.reviewer_note).toBe("same text as 3 other accounts"); // internal note, not shown to the player
    expect(me.json.taskUsage.thread).toEqual({ season: 1, today: expect.any(Number) });

    const out = await call(`/v1/admin/signals/${lid}/outcomes`, { method: "POST", headers: admin, body: { outcomes: { kolReplied: true, introduction: true } } });
    expect(out.json.bonusCredits).toBe(0); // v1 flags pay nothing on a v2 reply
    const out2 = await call(`/v1/admin/signals/${lid}/outcomes`, { method: "POST", headers: admin, body: { outcomes: { targetEngaged: true } } });
    expect(out2.json.bonusCredits).toBe(25);
    const csv = await call("/v1/admin/signals.csv", { headers: admin });
    expect(csv.status).toBe(200);
    const head = csv.text.split("\r\n")[0];
    expect(head).toBe("Date,Contributor,X Handle,Target Account,Target Post URL,Signal URL,Signal Type,Topic,ONMX Mentioned?,Why Relevant,Quality,Impressions,Replies Generated,Likes,Target Replied/Quoted?,KOL Followed? (legacy),Outcome / Notes,Reward Status");
    expect(csv.text).toContain("Approved: 35 points");
    expect(csv.text).toContain("Start a thread");
    expect(csv.text).toContain("Reply to a relevant non-OM post");
    expect(csv.text).toContain("Rejected: copied_line");
  });

  it("referral-pct-v1: inviter earns 5% and inviter's inviter 2.5% of every approved signal's points (?ref= codes)", async () => {
    const top = await register("ref_top");
    const mid = await register("ref_mid", top.json.refCode);
    expect(mid.json.referral.status).toBe("pending");
    expect(mid.json.referral.referrer).toBe("@ref_top");
    expect(mid.json.referral.via).toBe("code");
    const m1 = await submit(mid.json.playerKey, "ref_mid");
    const new1 = await register("ref_new", mid.json.refCode);
    const n1 = await submit(new1.json.playerKey, "ref_new");
    const n2 = { json: { id: await insertLegacyReply(new1.json.playerId, "ref_new") } }; // legacy reply: 10 + 25 bonus

    let meMid = await call("/v1/signals/me", { headers: { ...preview, "X-Player-Key": mid.json.playerKey } });
    expect(meMid.json.referrals.pending).toBe(1);
    expect(meMid.json.referrals.qualified).toBe(0);
    expect(meMid.json.referrals.cap).toBe(250000);
    expect((await ledger(mid.json.playerId)).length).toBe(0); // no credit for a signup alone

    // rejection pays nothing
    await reject(n1.json.id, "engagement_bait");
    expect((await ledger(mid.json.playerId)).length).toBe(0);

    // mid's own approved reply (10 points) → top earns 5% = 0.5 (mid has no level-2 above top)
    const apm = await approve(m1.json.id);
    expect(apm.json.referral.grants).toEqual([{ kind: "referral_l1", credits: 0.5, share: 0.5, capped: false }]);
    expect((await ledger(top.json.playerId)).find((x) => x.kind === "referral_l1").credits).toBe(0.5);

    // ref_new's reply + target engagement bonus = 35 points → mid 5% = 1.75, top 2.5% = 0.875
    const ap = await approve(n2.json.id, "accepted", { targetEngaged: true });
    expect(ap.json.referral.status).toBe("granted");
    expect(ap.json.referral.grants).toEqual([
      { kind: "referral_l1", credits: 1.75, share: 1.75, capped: false },
      { kind: "referral_l2", credits: 0.875, share: 0.875, capped: false },
    ]);
    let lt = await ledger(top.json.playerId);
    expect(lt.filter((x) => x.kind === "referral_l2").map((x) => x.credits)).toEqual([0.875]);
    meMid = await call("/v1/signals/me", { headers: { ...preview, "X-Player-Key": mid.json.playerKey } });
    expect(meMid.json.referrals.qualified).toBe(1);
    expect(meMid.json.referrals.pending).toBe(0);
    expect(meMid.json.referrals.l1Credits).toBe(1.75);
    expect(meMid.json.referrals.seasonPoints).toBe(1.75);

    // every later approval pays again (not just the first)
    const n3 = await submit(new1.json.playerKey, "ref_new");
    const ap3 = await approve(n3.json.id, "strong"); // 10 points (tiers are flat)
    expect(ap3.json.referral.grants.map((g) => g.credits)).toEqual([0.5, 0.25]);
    expect((await ledger(mid.json.playerId)).filter((x) => x.kind === "referral_l1").map((x) => x.credits).sort()).toEqual([0.5, 1.75]);

    // outcome update recomputes the shares for that signal (bonus removed → 10 points → 0.5 / 0.25)
    const out = await call(`/v1/admin/signals/${n2.json.id}/outcomes`, { method: "POST", headers: admin, body: { outcomes: {} } });
    expect(out.json.referral.grants.map((g) => g.credits)).toEqual([0.5, 0.25]);
    const rowsN2 = (await env.DB.prepare(`SELECT kind, credits FROM credit_ledger WHERE source_id = ? AND kind LIKE 'referral_%' ORDER BY kind`).bind(n2.json.id).all()).results;
    expect(rowsN2).toEqual([{ kind: "referral_l1", credits: 0.5 }, { kind: "referral_l2", credits: 0.25 }]);

    // revoke removes that signal's referral rows; referral stays qualified via the other approved signal
    const rv = await call(`/v1/admin/signals/${n2.json.id}/revoke`, { method: "POST", headers: admin, body: { reason: "found to be copy/paste" } });
    expect(rv.json.referralReset).toBe(true);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM credit_ledger WHERE source_id = ?`).bind(n2.json.id).first()).n).toBe(0);
    const ref = await env.DB.prepare(`SELECT status, qualifying_signal_id FROM referrals WHERE referred_id = ?`).bind(new1.json.playerId).first();
    expect(ref).toEqual({ status: "qualified", qualifying_signal_id: n3.json.id });
    lt = await ledger(top.json.playerId);
    expect(lt.filter((x) => x.kind === "referral_l2").map((x) => x.credits)).toEqual([0.25]); // only n3's share left
  });

  it("self-referral blocked; referrer immutable; unknown code ignored", async () => {
    const a = await register("self_a");
    const selfTry = await register("self_b", a.json.refCode, { "X-Player-Key": a.json.playerKey });
    expect(selfTry.status).toBe(400);
    expect(selfTry.json.error).toBe("self_referral");
    const sameHandle = await register("self_a", a.json.refCode);
    expect(sameHandle.status).toBe(409);
    const unk = await register("self_c", "ZZZZZZZZ");
    expect(unk.status).toBe(200);
    expect(unk.json.referral.status).toBe("ignored");
    // no endpoint can change a referrer after registration
    const again = await register("self_c", a.json.refCode);
    expect(again.status).toBe(409);
    const row = await env.DB.prepare(`SELECT referrer_id FROM signal_players WHERE id = ?`).bind(unk.json.playerId).first();
    expect(row.referrer_id).toBeNull();
    const res = await call(`/v1/referral/resolve?code=${a.json.refCode}`);
    expect(res.json).toEqual({ ok: true, valid: true, referrer: "@self_a" });
  });

  it("cap: 250,000 referral points per account per season — a grant is cut to the room left, then 0", async () => {
    const r = await register("cap_ref");
    const rid = r.json.playerId;
    const now = new Date().toISOString();
    await env.DB.prepare(`INSERT INTO credit_ledger (id, player_id, season, kind, credits, label, source_id, created_at) VALUES (?, ?, 1, 'referral_l1', ?, 'seed', 'seed-src-1', ?)`).bind("seedcap1", rid, 249999.9, now).run();
    const n = await register("cap_new", r.json.refCode);
    const s1 = await submit(n.json.playerKey, "cap_new");
    const ap = await approve(s1.json.id); // 10 points → share 0.5, room 0.1
    expect(ap.json.referral.grants).toEqual([{ kind: "referral_l1", credits: 0.1, share: 0.5, capped: true }]);
    const s2 = await submit(n.json.playerKey, "cap_new");
    const ap2 = await approve(s2.json.id);
    expect(ap2.json.referral.grants).toEqual([{ kind: "referral_l1", credits: 0, share: 0.5, capped: true }]);
    const total = await env.DB.prepare(`SELECT SUM(credits) AS c, COUNT(*) AS n FROM credit_ledger WHERE player_id = ? AND kind LIKE 'referral_%'`).bind(rid).first();
    expect(total.n).toBe(2);
    expect(Math.round(total.c * 1e6) / 1e6).toBe(250000);
  });

  it("/referral/<handle>: 302 to the join page with a signed 30-day token + cookie; unknown handle redirects without one", async () => {
    const a = await register("Link_Owner");
    const res = await call("/referral/LINK_owner");
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("Location"));
    expect(loc.origin + loc.pathname).toBe("https://onchain-matrix.github.io/onmx-gamification/");
    expect(loc.hash).toBe("#signalsPanel");
    expect(loc.searchParams.get("ref")).toBe(a.json.refCode);
    const rt = loc.searchParams.get("rt");
    expect(rt).toMatch(/^v1\.[A-Z0-9]+\.\d+\.[0-9a-f]{32}$/);
    const exp = Number(rt.split(".")[2]);
    expect(exp - Math.floor(Date.now() / 1000)).toBeGreaterThan(30 * 86400 - 60);
    const cookie = res.headers.get("Set-Cookie");
    expect(cookie).toBe(`onmx_ref=${rt}; Max-Age=2592000; Path=/; Secure; HttpOnly; SameSite=Lax`);
    expect(res.headers.get("cache-control")).toBe("no-store");

    const unk = await call("/referral/nobody_here_x");
    expect(unk.status).toBe(302);
    expect(unk.headers.get("Set-Cookie")).toBeNull();
    const ul = new URL(unk.headers.get("Location"));
    expect(ul.searchParams.get("rt")).toBeNull();
    expect(ul.searchParams.get("ref")).toBeNull();
    const bad = await call("/referral/%E0%A4%A");
    expect(bad.status).toBe(302);
    expect(bad.headers.get("Set-Cookie")).toBeNull();

    // join with the token (as the page sends it) saves the referrer-recruit pair
    const j = await call("/v1/signals/register", { method: "POST", body: { handle: "link_recruit", refToken: rt }, headers: preview });
    expect(j.json.referral).toEqual({ status: "pending", referrer: "@link_owner", via: "link" });
    const pair = await env.DB.prepare(`SELECT referrer_id, status FROM referrals WHERE referred_id = ?`).bind(j.json.playerId).first();
    expect(pair).toEqual({ referrer_id: a.json.playerId, status: "pending" });

    // the Worker's own cookie also works when a browser sends it
    const c = await call("/v1/signals/register", { method: "POST", body: { handle: "link_cookie" }, headers: { ...preview, Cookie: `x=1; onmx_ref=${rt}` } });
    expect(c.json.referral.via).toBe("link");

    // expired (31 days later) → no referral, and no fallback to the plain code: no retroactive claims
    const late = await call("/v1/signals/register", { method: "POST", body: { handle: "link_late", refToken: rt, ref: a.json.refCode }, headers: preview, nowMs: Date.now() + 31 * 86400 * 1000 });
    expect(late.status).toBe(200);
    expect(late.json.referral).toEqual({ status: "ignored", reason: "ref_token_expired" });
    expect(await env.DB.prepare(`SELECT 1 FROM referrals WHERE referred_id = ?`).bind(late.json.playerId).first()).toBeNull();
    // tampered → ignored
    const forged = rt.replace(/\.[0-9a-f]{32}$/, "." + "0".repeat(32));
    const f = await call("/v1/signals/register", { method: "POST", body: { handle: "link_forged", refToken: forged }, headers: preview });
    expect(f.json.referral).toEqual({ status: "ignored", reason: "invalid_ref_token" });
    // self-referral through a link is still blocked
    const self = await call("/v1/signals/register", { method: "POST", body: { handle: "link_owner2", refToken: rt }, headers: { ...preview, "X-Player-Key": a.json.playerKey } });
    expect(self.json.error).toBe("self_referral");
    // a referred player can't be re-referred: re-registering the same handle is refused, referrer unchanged
    const again = await call("/v1/signals/register", { method: "POST", body: { handle: "link_recruit", refToken: rt }, headers: preview });
    expect(again.status).toBe(409);
  });

  it("reviewer list shows a Referee score read-only when a signal_scores row exists; none otherwise; nothing is approved", async () => {
    const r = await register("score_view");
    const s1 = await submit(r.json.playerKey, "score_view");
    const s2 = await submit(r.json.playerKey, "score_view");
    await env.DB.prepare(`INSERT INTO signal_scores (signal_id, status, prescreen_verdict, model, prompt_version, substance, confidence, suggested_tier, reasons_json, flags_json, would_auto_approve, scored_at)
      VALUES (?, 'scored', 'pass', 'm', 'substance-v1', 82, 0.9, 'strong', ?, ?, 1, ?)`).bind(s1.json.id, JSON.stringify(["Adds a concrete treasury question"]), JSON.stringify(["mentions_onmx"]), new Date().toISOString()).run();
    const list = await call("/v1/admin/signals?status=pending&limit=500", { headers: admin });
    expect(list.status).toBe(200);
    const a = list.json.signals.find((x) => x.id === s1.json.id);
    const b = list.json.signals.find((x) => x.id === s2.json.id);
    expect(a.score).toMatchObject({ status: "scored", substance: 82, confidence: 0.9, suggestedTier: "strong", reasons: ["Adds a concrete treasury question"], flags: ["mentions_onmx"], prescreenVerdict: "pass", wouldAutoApprove: true });
    expect(b.score).toBeNull();
    expect(a.status).toBe("pending");
    expect((await ledger(r.json.playerId)).length).toBe(0);
    // admin delete also removes the score row (signal_scores references signals)
    const d = await call(`/v1/admin/players/${r.json.playerId}/delete`, { method: "POST", headers: admin, body: {} });
    expect(d.status).toBe(200);
    expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM signal_scores WHERE signal_id = ?`).bind(s1.json.id).first()).n).toBe(0);
  });

  it("admin delete removes a test player and all rows", async () => {
    const p = await register("tmp_del");
    await submit(p.json.playerKey, "tmp_del");
    const d = await call(`/v1/admin/players/${p.json.playerId}/delete`, { method: "POST", headers: admin, body: {} });
    expect(d.status).toBe(200);
    const left = await env.DB.prepare(`SELECT (SELECT COUNT(*) FROM signal_players WHERE id = ?1) + (SELECT COUNT(*) FROM signals WHERE player_id = ?1) AS n`).bind(p.json.playerId).first();
    expect(left.n).toBe(0);
  });

  it("CSRF: mutations from a foreign origin are rejected", async () => {
    const r = await call("/v1/signals/register", { method: "POST", body: { handle: "evil1" }, headers: { ...preview, Origin: "https://evil.example" } });
    expect(r.status).toBe(403);
  });
});

describe("launch date guard", () => {
  afterEach(() => { clock.nowMs = START_MS; });

  it("approval before the start returns 409 season_not_started, leaves the signal pending, and writes no ledger rows", async () => {
    const r = await register("guard_before");
    const s = await submit(r.json.playerKey, "guard_before");
    expect(s.status).toBe(200);
    expect(s.json.status).toBe("pending");
    clock.nowMs = START_MS - 1;
    const ap = await approve(s.json.id);
    expect(ap.status).toBe(409);
    expect(ap.json.error).toBe("season_not_started");
    expect(ap.json.startsAt).toBe(POLICY.seasonStart);
    const row = await env.DB.prepare(`SELECT status, base_credits, bonus_credits, reviewed_at FROM signals WHERE id = ?`).bind(s.json.id).first();
    expect(row.status).toBe("pending");
    expect(row.base_credits).toBe(0);
    expect(row.reviewed_at).toBeNull();
    expect((await ledger(r.json.playerId)).length).toBe(0);
  });

  it("approval at the start instant succeeds and writes ledger rows; 1ms before still refused", async () => {
    const r = await register("guard_atstart");
    const s = await submit(r.json.playerKey, "guard_atstart");
    const early = await call(`/v1/admin/signals/${s.json.id}/approve`, { method: "POST", headers: admin, body: { tier: "accepted" }, nowMs: START_MS - 1 });
    expect(early.status).toBe(409);
    expect(early.json.error).toBe("season_not_started");
    const ap = await call(`/v1/admin/signals/${s.json.id}/approve`, { method: "POST", headers: admin, body: { tier: "accepted" }, nowMs: START_MS });
    expect(ap.status).toBe(200);
    expect(ap.json.status).toBe("approved");
    expect(ap.json.baseCredits).toBe(10);
    const l = await ledger(r.json.playerId);
    expect(l.map((x) => [x.kind, x.credits])).toEqual([["signal", 10]]);
  });

  it("referral shares before the start give nothing (approve path and grantReferralShares itself), including L2", async () => {
    clock.nowMs = START_MS; // set up players and a pending referral at/after start
    const top = await register("guard_l2top");
    const mid = await register("guard_l2mid", top.json.refCode);
    const m1 = await submit(mid.json.playerKey, "guard_l2mid");
    expect((await approve(m1.json.id)).json.referral.status).toBe("granted"); // top earns 5% of mid's points
    const newbie = await register("guard_l2new", mid.json.refCode);
    const n1 = await submit(newbie.json.playerKey, "guard_l2new");

    clock.nowMs = START_MS - 1;
    const ap = await approve(n1.json.id);
    expect(ap.status).toBe(409);
    expect(ap.json.error).toBe("season_not_started");
    const ref = await env.DB.prepare(`SELECT status, qualified_at, qualifying_signal_id FROM referrals WHERE referred_id = ?`).bind(newbie.json.playerId).first();
    expect(ref.status).toBe("pending");
    expect(ref.qualified_at).toBeNull();
    expect((await ledger(mid.json.playerId)).filter((x) => x.kind === "referral_l1").length).toBe(0);
    expect((await ledger(top.json.playerId)).filter((x) => x.kind === "referral_l2").length).toBe(0);

    // Direct call: still no writes if someone invoked qualification before the start
    const direct = await grantReferralShares(envAt(START_MS - 1), newbie.json.playerId, n1.json.id, 1, 5, new Date(START_MS - 1).toISOString());
    expect(direct).toEqual({ status: "season_not_started", grants: [] });
    const ref2 = await env.DB.prepare(`SELECT status FROM referrals WHERE referred_id = ?`).bind(newbie.json.playerId).first();
    expect(ref2.status).toBe("pending");
    expect((await ledger(mid.json.playerId)).filter((x) => x.kind === "referral_l1").length).toBe(0);
    expect((await ledger(top.json.playerId)).filter((x) => x.kind === "referral_l2").length).toBe(0);
  });

  it("outcome bonus grants are refused before the start and the existing bonus is left unchanged", async () => {
    clock.nowMs = START_MS;
    const r = await register("guard_bonus");
    const s = { json: { id: await insertLegacyReply(r.json.playerId, "guard_bonus") } };
    const ap = await approve(s.json.id, "accepted", { targetEngaged: true });
    expect(ap.status).toBe(200);
    expect(ap.json.bonusCredits).toBe(25);
    clock.nowMs = START_MS - 1;
    const out = await call(`/v1/admin/signals/${s.json.id}/outcomes`, { method: "POST", headers: admin, body: { outcomes: { targetEngaged: false } } });
    expect(out.status).toBe(409);
    expect(out.json.error).toBe("season_not_started");
    const row = await env.DB.prepare(`SELECT bonus_credits FROM signals WHERE id = ?`).bind(s.json.id).first();
    expect(row.bonus_credits).toBe(25);
    const l = await ledger(r.json.playerId);
    expect(l.filter((x) => x.kind === "signal_bonus").map((x) => x.credits)).toEqual([25]);
  });

  it("Season 1 claims before the start are refused (409 season_not_started, no extra daily slots); rejects stay allowed", async () => {
    clock.nowMs = START_MS - 1;
    const r = await register("guard_submit");
    const s = await submit(r.json.playerKey, "guard_submit");
    expect(s.status).toBe(409);
    expect(s.json.error).toBe("season_not_started");
    expect(s.json.startsAt).toBe(POLICY.seasonStart);
    // a row already pending (e.g. a legacy reply) can still be rejected before the start
    const lid = await insertLegacyReply(r.json.playerId, "guard_submit");
    const rj = await reject(lid, "off_topic_or_unverified");
    expect(rj.status).toBe(200);
    expect(rj.json.status).toBe("rejected");
    expect((await ledger(r.json.playerId)).length).toBe(0);
    // at the start instant claims open
    expect((await submit(r.json.playerKey, "guard_submit", {}, START_MS)).status).toBe(200);
  });

  it("season-end guard: at/after Dec 25 12:00 PM ET submissions, approvals, bonuses and referral grants are refused (409 season_ended); 1 ms before still works", async () => {
    clock.nowMs = START_MS;
    const top = await register("end_top");
    const r = await register("end_player", top.json.refCode);
    const s1 = await submit(r.json.playerKey, "end_player");
    const s2 = await submit(r.json.playerKey, "end_player");
    const s3 = await submit(r.json.playerKey, "end_player");
    // last millisecond of the season: approval still grants (incl. referral share)
    const last = await call(`/v1/admin/signals/${s1.json.id}/approve`, { method: "POST", headers: admin, body: { tier: "accepted" }, nowMs: END_MS - 1 });
    expect(last.status).toBe(200);
    expect(last.json.referral.grants.map((g) => g.credits)).toEqual([0.5]);
    clock.nowMs = END_MS;
    const ap = await approve(s2.json.id);
    expect(ap.status).toBe(409);
    expect(ap.json).toEqual({ ok: false, error: "season_ended", endedAt: "2026-12-25T12:00:00-05:00" });
    const row = await env.DB.prepare(`SELECT status, base_credits FROM signals WHERE id = ?`).bind(s2.json.id).first();
    expect(row).toEqual({ status: "pending", base_credits: 0 });
    const sub = await submit(r.json.playerKey, "end_player");
    expect(sub.status).toBe(409);
    expect(sub.json.error).toBe("season_ended");
    const out = await call(`/v1/admin/signals/${s1.json.id}/outcomes`, { method: "POST", headers: admin, body: { outcomes: { targetEngaged: true } } });
    expect(out.status).toBe(409);
    expect(out.json.error).toBe("season_ended");
    const direct = await grantReferralShares(envAt(END_MS), r.json.playerId, s3.json.id, 1, 5, new Date(END_MS).toISOString());
    expect(direct).toEqual({ status: "season_ended", grants: [] });
    expect((await ledger(r.json.playerId)).map((x) => [x.kind, x.credits])).toEqual([["signal", 10]]);
    expect((await ledger(top.json.playerId)).map((x) => [x.kind, x.credits])).toEqual([["referral_l1", 0.5]]);
    // rejects stay allowed after the end (they grant nothing)
    const rj = await reject(s3.json.id, "cap_or_duplicate");
    expect(rj.status).toBe(200);
  });
});

describe("season1-tasks-v1 shared table (owner approved handoff Dec 2 2026)", () => {
  it("shared task table: 12 tasks (98 once + 81/day), legacy reply 10 + 25, deposit formula kept (not in the table)", () => {
    expect(POINTS_TASKS_POLICY.version).toBe("season1-tasks-v1");
    expect(POINTS_TASKS_POLICY.claimPoints).toEqual({ pin_post: 25, bio_tag: 20, meme: 30, follow_om: 3, orig_post: 15, thread: 20, quote_om: 10, reply_om: 10, reply_non_om: 10, like_om: 3, repost_om: 8, translate_post: 15 });
    expect(POINTS_TASKS_POLICY.legacyV2Points).toEqual({ reply: 10 });
    expect(POINTS_TASKS_POLICY.targetEngagementBonus).toBe(25);
    expect(POINTS_TASKS_POLICY.deposit).toEqual({ coefficient: 5, capPointsPerSeason: 250, formulaVersion: "sqrt-v1" });
    expect([1, 100, 2500, 3000].map((x) => depositPoints(x))).toEqual([5, 50, 250, 250]);
    expect(SIGNAL_POLICY.maxClaimsPerTargetAccountPerDay).toBe(1);
    expect(SIGNAL_POLICY.maxSubmissionsPerDay).toBe(13);
    expect(SIGNAL_POLICY.maxPendingTotal).toBe(30);
  });

  it("thread claims need no target; legacy types are not submittable; reply_non_om target account limited per day", async () => {
    const r = await register("pt_thread");
    const key = r.json.playerKey;
    const th = await submit(key, "pt_thread", { type: "thread", targetUrl: "" });
    expect(th.status).toBe(200);
    for (const type of ["reply", "notifications", "quote", "connect", "discover", "standalone"]) {
      const x = await submit(key, "pt_thread", { type });
      expect(x.status).toBe(400);
      expect(x.json.error).toBe("invalid_type");
    }
    const D = START_MS + 2 * 864e5;
    const a = await submit(key, "pt_thread", { targetUrl: `https://x.com/SameTarget/status/${sid()}` }, D);
    expect(a.status).toBe(200);
    const b = await submit(key, "pt_thread", { targetUrl: `https://x.com/sametarget/status/${sid()}` }, D);
    expect(b.status).toBe(409);
    expect(b.json.error).toBe("target_daily_limit");
    // another player may still claim on that target account the same day
    const o = await register("pt_other");
    expect((await submit(o.json.playerKey, "pt_other", { targetUrl: `https://x.com/SameTarget/status/${sid()}` }, D)).status).toBe(200);
    const ap = await approve(th.json.id, "outstanding");
    expect(ap.json.baseCredits).toBe(20);
  });

  it("a legacy v1 row still pending at cutover is approved with the v1 table (never zeroed)", async () => {
    const r = await register("pt_legacy");
    const id = ("a".repeat(32) + sid()).slice(-32).replace(/[^a-f0-9]/g, "a");
    await env.DB.prepare(`INSERT INTO signals (id, player_id, season, signal_type, signal_url, signal_key, target_url, target_key, target_handle, topic, onmx_mentioned, why, status, submitted_at, submitted_day, preview)
      VALUES (?, ?, 1, 'connect', ?, ?, NULL, NULL, NULL, 'rwa', 0, 'Legacy connect signal from v1.', 'pending', ?, ?, 0)`)
      .bind(id, r.json.playerId, `https://x.com/pt_legacy/status/${sid()}`, sid(), new Date(START_MS).toISOString(), new Date(START_MS).toISOString().slice(0, 10)).run();
    const ap = await approve(id, "strong", { introduction: true });
    expect(ap.status).toBe(200);
    expect(ap.json.baseCredits).toBe(12);
    expect(ap.json.bonusCredits).toBe(15);
  });
});
