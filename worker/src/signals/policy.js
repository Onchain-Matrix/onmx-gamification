import { REFERRAL_POLICY as SHARED_REFERRAL_POLICY, referralL1Points, referralL2Points, capReferralGrant } from "../../../src/referral-tiers.js";
import { POINTS_TASKS_POLICY } from "../../../src/points-tasks.js";
import { SEASON1_TASKS, SEASON1_TASK_IDS, SEASON1_TASK_BY_ID, OM_HANDLES, REJECT_REASONS, REJECT_CODES, isRejectCode, rejectMessage } from "../../../src/season1-tasks.js";
import { POLICY, toInstantMs } from "../claims/policy.js";

export { POLICY, toInstantMs };


/**
 * Matrix Signals + referral policy (Signals table: owner approved Nov 13 2026;
 * referral-pct-v1: owner approved Nov 18 2026, replacing the Nov 14 tiers).
 * Mirrors SIGNALS / REFERRAL_TIERS in src/config.js. The Worker is the source of truth for granted points.
 */
export const REFERRAL_POLICY = SHARED_REFERRAL_POLICY;
export { referralL1Points, referralL2Points, capReferralGrant };
export { POINTS_TASKS_POLICY, SEASON1_TASKS, SEASON1_TASK_IDS, SEASON1_TASK_BY_ID, OM_HANDLES, REJECT_REASONS, REJECT_CODES, isRejectCode, rejectMessage };

/**
 * season1-tasks-v1 (owner approved handoff Dec 2 2026; replaces points-tasks-v1 / signals-policy-v2).
 * Every value is in POINTS. One approved claim earns the FLAT task value from src/season1-tasks.js (12 tasks, 3 waves,
 * all waves open all season). Reviewer tiers stay as quality labels (and the Referee's suggestion) but never multiply.
 * Caps (enforced in handlers.js at submit AND at approval): once per season, or perDay per UTC day; reply_non_om is
 * 2 per UTC day on different target accounts.
 * Legacy types can no longer be submitted but stay readable and scorable so a cutover never zeroes a row:
 *   - points-tasks-v1 "reply" (10 + target engagement +25) — LEGACY_V2
 *   - signals-policy-v1 quote / connect / discover / standalone — LEGACY_V1
 * ("thread" is both a v2 type and a Season 1 type; it now scores the Season 1 value, 20 points.)
 */
const LEGACY_V1 = Object.freeze({
  basePoints: Object.freeze({ quote: 4, connect: 6, discover: 6, standalone: 2 }),
  tierMultiplier: Object.freeze({ accepted: 1, strong: 2, outstanding: 4 }),
  outcomeBonus: Object.freeze({ kolReplied: 5, kolFollowed: 3, directInterest: 5, introduction: 15 }),
  bonusCapPerSignal: 25,
});
export const SIGNAL_POLICY = Object.freeze({
  version: "signals-policy-v3",
  tasksVersion: POINTS_TASKS_POLICY.version,
  // Points for ONE approved claim (flat). Column / key names keep "credits" for D1 compatibility; values are points.
  basePoints: Object.freeze({ ...POINTS_TASKS_POLICY.legacyV2Points, ...POINTS_TASKS_POLICY.claimPoints }),
  baseCredits: Object.freeze({ ...POINTS_TASKS_POLICY.legacyV2Points, ...POINTS_TASKS_POLICY.claimPoints }),
  // Quality labels only (all × 1). Kept so the reviewer flow and Referee suggestions keep working.
  tierMultiplier: Object.freeze({ accepted: 1, strong: 1, outstanding: 1 }),
  outcomeBonus: Object.freeze({ targetEngaged: POINTS_TASKS_POLICY.targetEngagementBonus }),
  bonusAppliesTo: POINTS_TASKS_POLICY.targetEngagementAppliesTo,
  bonusCapPerSignal: POINTS_TASKS_POLICY.targetEngagementBonus,
  types: SEASON1_TASK_IDS,
  tasks: SEASON1_TASK_BY_ID,
  omHandles: OM_HANDLES,
  legacyV2Types: Object.freeze(Object.keys(POINTS_TASKS_POLICY.legacyV2Points)),
  legacyTypes: Object.freeze(Object.keys(LEGACY_V1.basePoints)),
  legacy: LEGACY_V1,
  topics: Object.freeze(["rwa", "bnb", "treasury", "defi", "stablecoin", "credit", "macro", "tokenomics", "data", "other"]),
  // 13 = 8 daily claim slots + 5 once tasks (finish everything on day 1). Per-task caps are enforced separately.
  maxSubmissionsPerDay: 13,     // per player, UTC day
  maxPendingTotal: 30,          // per player at any time
  maxClaimsPerTargetAccountPerDay: POINTS_TASKS_POLICY.claimLimits.perTargetAccountPerDay,
  whyMin: 10,
  whyMax: 280,
});

/** Task definition for a Season 1 type, or null (legacy / unknown). */
export function taskDef(type, p = SIGNAL_POLICY) {
  return (p.tasks && p.tasks[type]) || null;
}

/** Points for one approved claim. New types: flat (any valid tier). Legacy v1 types: v1 base × v1 tier. Unknown ⇒ 0. */
export function signalBaseCredits(type, tier, p = SIGNAL_POLICY) {
  if (!p.tierMultiplier[tier]) return 0;
  const flat = p.basePoints[type];
  if (flat) return flat * p.tierMultiplier[tier];
  const lb = p.legacy && p.legacy.basePoints[type];
  const lm = p.legacy && p.legacy.tierMultiplier[tier];
  return lb && lm ? lb * lm : 0;
}

/**
 * Outcome bonus points. New model: +25 only on a reply whose target replied to / quoted it (outcomes.targetEngaged === true).
 * Legacy v1 types keep the v1 bonus table (capped at 25). type omitted ⇒ treated as a reply.
 */
export function signalBonusCredits(outcomes = {}, type = "reply", p = SIGNAL_POLICY) {
  if (!outcomes) return 0;
  if (p.legacy && p.legacy.basePoints[type]) {
    let s = 0;
    for (const [k, v] of Object.entries(p.legacy.outcomeBonus)) if (outcomes[k] === true) s += v;
    return Math.min(s, p.legacy.bonusCapPerSignal);
  }
  if (!p.bonusAppliesTo.includes(type)) return 0;
  let s = 0;
  for (const [k, v] of Object.entries(p.outcomeBonus)) if (outcomes[k] === true) s += v;
  return Math.min(s, p.bonusCapPerSignal);
}

const X_HOSTS = new Set(["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "mobile.x.com"]);
const HANDLE_RE = /^[A-Za-z0-9_]{1,15}$/;
const RESERVED = new Set(["i", "home", "explore", "search", "settings", "intent", "share", "hashtag", "notifications", "messages"]);

export function canonHandle(raw) {
  const h = String(raw ?? "").trim().replace(/^@+/, "");
  if (!HANDLE_RE.test(h)) return null;
  return h.toLowerCase();
}

/** Parse an x.com / twitter.com status URL → { handle, statusId, url } or null. */
export function parseStatusUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (!X_HOSTS.has(u.hostname.toLowerCase())) return null;
  const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status(?:es)?\/(\d{5,25})(?:\/.*)?$/);
  if (!m || RESERVED.has(m[1].toLowerCase())) return null;
  const handle = m[1].toLowerCase();
  return { handle, statusId: m[2], url: `https://x.com/${m[1]}/status/${m[2]}` };
}

/** Parse an x.com profile URL → { handle, url } or null. */
export function parseProfileUrl(raw) {
  let u;
  try { u = new URL(String(raw ?? "").trim()); } catch { return null; }
  if (!X_HOSTS.has(u.hostname.toLowerCase())) return null;
  const m = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
  if (!m || RESERVED.has(m[1].toLowerCase())) return null;
  return { handle: m[1].toLowerCase(), url: `https://x.com/${m[1]}` };
}

/**
 * Validate a player submission. Returns { ok, value } or { ok:false, error }.
 * season1-tasks-v1: only the 12 Season 1 task types can be submitted. Proof links depend on the task (src/season1-tasks.js):
 *  - proof.signal "required": a post by the player's own handle (X handle tied to the profile).
 *  - proof.target "om_post": a post by @Onchain_Matrix; "non_om_post": a post by another account (not OM, not the player);
 *    "none": no target link (the Referee checks the player's profile; e.g. bio tag, follow).
 * Topic and "why" are optional for Season 1 tasks (topic defaults to "other"; why defaults to ""). Account-verified tasks
 * (requiresLink false) ignore any link sent.
 * target_key is namespaced by task ("like_om:<statusId>") so one OM post can be used by several different tasks.
 */
export function validateSubmission(body, playerHandle, p = SIGNAL_POLICY) {
  const type = String(body?.type || "").toLowerCase();
  const task = taskDef(type, p);
  if (!task || !p.types.includes(type)) return { ok: false, error: "invalid_type" };
  const rawTopic = String(body?.topic || "").toLowerCase();
  const topic = rawTopic || "other";
  if (!p.topics.includes(topic)) return { ok: false, error: "invalid_topic" };
  // The public form no longer asks for a note; an omitted/empty "why" is stored as "". (An API caller may still send one.)
  const why = String(body?.why ?? "").trim().replace(/\s+/g, " ");
  if (why.length > p.whyMax) return { ok: false, error: "invalid_why" };

  // requiresLink === false ⇒ account-verified task (pin, bio, follow, like, repost): any signal/target URL is ignored,
  // so signal_key / target_key stay NULL (no UNIQUE collisions between players) and per-player caps do the limiting.
  let signal = null;
  const rawSignal = task.requiresLink ? String(body?.signalUrl ?? "").trim() : "";
  if (task.requiresLink) {
    signal = parseStatusUrl(rawSignal);
    if (!signal) return { ok: false, error: "invalid_signal_url" };
    if (signal.handle !== playerHandle) return { ok: false, error: "signal_not_by_player" };
  }

  let target = null;
  const rawTarget = task.requiresLink ? String(body?.targetUrl ?? "").trim() : "";
  if (task.proof.target === "om_post" || task.proof.target === "non_om_post") {
    if (!rawTarget) return { ok: false, error: "target_required" };
    const st = parseStatusUrl(rawTarget);
    if (!st) return { ok: false, error: "invalid_target_url" };
    const isOm = p.omHandles.includes(st.handle);
    if (task.proof.target === "om_post" && !isOm) return { ok: false, error: "target_not_om" };
    if (task.proof.target === "non_om_post" && isOm) return { ok: false, error: "target_is_om" };
    if (st.handle === playerHandle) return { ok: false, error: "target_is_self" };
    target = { key: `${type}:${st.statusId}`, url: st.url, handle: st.handle, statusId: st.statusId };
  }
  if (signal && target && signal.statusId === target.statusId) return { ok: false, error: "signal_equals_target" };

  return {
    ok: true,
    value: {
      type,
      topic,
      why,
      onmxMentioned: body?.onmxMentioned === true || body?.onmxMentioned === "yes",
      signalUrl: signal ? signal.url : null,
      signalKey: signal ? signal.statusId : null,
      targetUrl: target ? target.url : null,
      targetKey: target ? target.key : null,
      targetHandle: target ? target.handle : null,
    },
  };
}

/** Sanitize reviewer outcome input. */
export function cleanOutcomes(o = {}) {
  const n = (v) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 && x < 1e10 ? x : null; };
  return {
    impressions: n(o.impressions),
    repliesGenerated: n(o.repliesGenerated),
    likes: n(o.likes),
    targetEngaged: o.targetEngaged === true,   // v2: target replied to / quoted the player's reply (+25)
    kolReplied: o.kolReplied === true,          // legacy v1 flags (scored only on legacy-type rows)
    kolFollowed: o.kolFollowed === true,
    directInterest: o.directInterest === true,
    introduction: o.introduction === true,
    notes: String(o.notes ?? "").slice(0, 500),
  };
}

/** Season start from the existing Worker policy (SEASON start in claims/policy.js). Do not hardcode a second date. */
export function seasonStartMs(policy = POLICY) {
  return toInstantMs(policy.seasonStart);
}

export function seasonEndMs(policy = POLICY) {
  return toInstantMs(policy.seasonEnd);
}

/** Inclusive start: approval at the exact season start instant is allowed. */
export function isSeasonStarted(nowMs, policy = POLICY) {
  return Number(nowMs) >= seasonStartMs(policy);
}

/**
 * Injectable clock for tests. Production uses Date.now().
 * env.nowMs may be a function or a number; env.NOW_MS may be a numeric binding.
 */
export function currentTimeMs(env) {
  if (typeof env?.nowMs === "function") {
    const n = Number(env.nowMs());
    if (Number.isFinite(n)) return n;
  }
  if (typeof env?.nowMs === "number" && Number.isFinite(env.nowMs)) return env.nowMs;
  const raw = env?.NOW_MS;
  if (raw != null && String(raw) !== "") {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return Date.now();
}

/** Exclusive end: at the exact season end instant the season is over. Applies to the configured season only. */
export function isSeasonEnded(nowMs, seasonNum = POLICY.seasonNumber, policy = POLICY) {
  return Number(seasonNum) === Number(policy.seasonNumber) && Number(nowMs) >= seasonEndMs(policy);
}

export function seasonEndedBody(policy = POLICY) {
  return { ok: false, error: "season_ended", endedAt: policy.seasonEnd };
}

export function seasonNotStartedBody(policy = POLICY) {
  return { ok: false, error: "season_not_started", startsAt: policy.seasonStart };
}
