// ONMX Gamification — PROVISIONAL CONFIG.
// EVERY value here is an ASSUMPTION / PLACEHOLDER unless marked as an owner decision.
// Edit the SEASON block below as the single source for season dates, prizes, referrals, and task points.

import { REFERRAL_POLICY, REFERRAL_TIERS } from "./referral-tiers.js";
import { POINTS_TASKS_POLICY, depositPoints } from "./points-tasks.js";
import { SEASON1_TASKS, SEASON1_TASK_IDS, WAVES, OM_HANDLES } from "./season1-tasks.js";
export { SEASON1_TASKS, SEASON1_TASK_IDS, SEASON1_TASK_BY_ID, SEASON1_POINTS, SEASON1_TASKS_VERSION, WAVES, OM_HANDLES, tasksForWave, capLabel, maxDailyClaims, oncePointsTotal, dailyPointsMax, maxTaskPoints, utcDatesTouched, REJECT_REASONS, REJECT_CODES, isRejectCode, rejectMessage, rejectLabel } from "./season1-tasks.js";
export { FAQ_ENTRIES, searchFaq } from "./faq-data.js";
export { POINTS_TASKS_POLICY, depositPoints, depositCapUsd, pointsToCredits, howToPlayTasks, howToPlayRules, pointsModelCopy } from "./points-tasks.js";
export { REFERRAL_POLICY, REFERRAL_TIERS, capReferralGrant, referralL1Points, referralL2Points, referralTierHeadline, referralTierRangeLabel, referralHowToCopy, referralPanelCopy, referralRulesLines, formatPoints } from "./referral-tiers.js";

/** Single editable season/campaign block. Bump number/start/end for Season 2+; never retie lifetimeStart. */
export const SEASON = Object.freeze({
  number: 1,
  // Owner-approved schedule (handoff t95u, Dec 2 2026): Fri Dec 4 12:00 PM ET → Fri Dec 25 12:00 PM ET
  // (2026-12-04T17:00:00Z → 2026-12-25T17:00:00Z; was Wed Dec 2 → Wed Dec 23).
  // Explicit -05:00 (EST) so browsers in any TZ parse Eastern times correctly.
  start: "2026-12-04T12:00:00-05:00",
  end: "2026-12-25T12:00:00-05:00",
  timeZone: "America/New_York",
  // FIXED campaign launch — both season/lifetime credit bars count from here; do not change when bumping SEASON.number.
  lifetimeStart: "2026-12-04T12:00:00-05:00",
  // Season 1 prize (owner decision Nov 13 2026). Visible copy lives in PRIZE_COPY below.
  prizes: Object.freeze({
    // Owner decision (Nov 13 2026): $600 total, paid in BNB — $300 / $200 / $100 for places 1–3.
    usdTotal: 600,
    usdSplit: Object.freeze([300, 200, 100]),
    payoutAsset: "BNB",
    // PROPOSED (not final): separate USD growth = growthPct × cumulative raised USD. Not converted to BNB here.
    growthPctOfRaisedUsd: 0.01
  }),
  // PLAYER TASKS — season1-tasks-v1 (owner approved handoff Dec 2 2026): 12 flat-point tasks in 3 waves, all open all season.
  // points = POINTS for ONE approved claim (flat; reviewer tiers never multiply). Values come from src/season1-tasks.js.
  // Engine compatibility: an approved claim becomes a task row { type: "signal_" + id, effort: 1 } ⇒ points.
  // Points are granted only by a reviewer approving the submission in the Worker — never self-awarded.
  tasks: Object.freeze(SEASON1_TASKS.map(t => Object.freeze({
    id: "signal_" + t.id, taskId: t.id, wave: t.wave, category: t.category, label: t.label, points: t.points,
    cap: t.cap, perDay: t.perDay, distinctTargets: t.distinctTargets, stayUntilSeasonEnd: t.stayUntilSeasonEnd, desc: t.desc
  }))),
  waves: WAVES,
  // LEGACY v1 signal types (no longer submittable). Points per approved claim at the old "accepted" tier, kept so rows
  // submitted before a cutover still score (engine effort = old tier multiplier).
  legacySignalTasks: Object.freeze([
    Object.freeze({ id: "signal_reply", label: "Reply to a target (points-tasks-v1)", points: POINTS_TASKS_POLICY.legacyV2Points.reply }),
    Object.freeze({ id: "signal_quote", label: "Quote post (legacy)", points: 4 }),
    Object.freeze({ id: "signal_connect", label: "Connect (legacy)", points: 6 }),
    Object.freeze({ id: "signal_discover", label: "Discover (legacy)", points: 6 }),
    Object.freeze({ id: "signal_standalone", label: "Standalone post (legacy)", points: 2 })
  ]),
  // LEGACY player tasks (replaced by Matrix Signals). Kept so older fixtures/sim still score; shown on the public page
  // only while PUBLIC_UI.signals is false (so the live page does not change until the owner flips the flag).
  legacyTasks: Object.freeze([
    Object.freeze({ id: "receipt_check", label: "Receipt check", points: 10 }),
    Object.freeze({ id: "verifier_checklist", label: "Verifier checklist", points: 40 }),
    Object.freeze({ id: "architect_ship", label: "Architect ship", points: 60 }),
    Object.freeze({ id: "circle_onboard", label: "Circle onboard", points: 25 }),
    Object.freeze({ id: "video_watch", label: "Video watch (one-time)", points: 5 })
  ]),
  // Season 1 referral — SERVER-SIDE (Worker + D1). Owner approved Nov 18 2026 (pre-launch correction): referral-pct-v1.
  // Level 1 earns 5% and level 2 earns 2.5% of the referred player's approved signal points; cap 250,000 referral points
  // per account per season. No self-referral; one referrer per player, set at registration and immutable.
  // Links /referral/<handle> are remembered 30 days; no retroactive claims. Referral points stay LIFETIME-ONLY. No welcome bonus.
  referral: Object.freeze({
    enabled: true,
    enabledSeasons: Object.freeze([1]),
    model: REFERRAL_POLICY.version,
    l1Percent: REFERRAL_POLICY.l1Percent,
    l2Percent: REFERRAL_POLICY.l2Percent,
    welcomeCredits: 0,     // no welcome bonus
    capPointsPerSeason: REFERRAL_POLICY.capPointsPerSeason,
    linkDays: REFERRAL_POLICY.linkDays,
    earnOn: REFERRAL_POLICY.earnOn,
    campaignId: "onmx-campaign"
  }),
  // PROVISIONAL treasury deposit task (POINTS, not Credits) — points-tasks-v1 sqrt-v1 (replaces exp-v1):
  // points = 5 × √(USD deposited), rounded to 2 decimals, capped at 250 points per player per season (cap reached at $2,500).
  // Claim is frozen ONCE at purchase (see freezeTreasuryBuyClaim). Later config/fund changes do NOT retro-score.
  // No verified deposit feed / identity linking is live yet (grants OFF).
  treasuryBuy: Object.freeze({
    status: "proposed", // not final owner terms
    formulaVersion: POINTS_TASKS_POLICY.deposit.formulaVersion,
    capPoints: POINTS_TASKS_POLICY.deposit.capPointsPerSeason, // max points / player / season
    coefficient: POINTS_TASKS_POLICY.deposit.coefficient,
    minUsd: 0, // formula defined for usd > 0; non-finite / <=0 ⇒ 0
  })
});

/**
 * PUBLIC UI SWITCHES — what visitors see on the live dashboard.
 * Features that are not live stay in the code but are hidden while their flag is false.
 * Flip a flag to true only with owner approval.
 */
export const PUBLIC_UI = Object.freeze({
  liveData: false,            // false ⇒ no fixture/test rows anywhere; season shown as upcoming/not launched even after the start time
  showTreasury: false,        // Treasury tab (index, buy-in scoring points) — not live
  showPrizeGrowth: false,     // 1% treasury-linked prize growth — not approved
  showReferral: false,        // LEGACY browser-local referral prototype — retired; keep false (replaced by `referral` below)
  signals: true,              // Matrix Signals tasks, submission form and Credit table — owner approved Nov 13 2026
  referral: true,             // server-side referral link / ?ref=CODE signup / pending vs qualified counts — owner approved Nov 13 2026
  showAirdropConversion: false // Credits → airdrop conversion copy — not announced
});

/**
 * MATRIX SIGNALS point table — season1-tasks-v1 (PROVISIONAL). Mirrors worker/src/signals/policy.js (Worker is authoritative).
 * Points for one APPROVED claim = flat task points from src/season1-tasks.js. Legacy points-tasks-v1 replies keep 10 + the
 * target engagement bonus (+25) so rows submitted before the cutover still score.
 * Reviewer tiers are quality labels only (× 1). Rejected / low-quality / spam = 0.
 */
const LEGACY_SIGNALS_V1 = Object.freeze({
  basePoints: Object.freeze({ quote: 4, connect: 6, discover: 6, standalone: 2 }),
  tierMultiplier: Object.freeze({ accepted: 1, strong: 2, outstanding: 4 }),
  outcomeBonus: Object.freeze({ kolReplied: 5, kolFollowed: 3, directInterest: 5, introduction: 15 }),
  bonusCapPerSignal: 25
});
export const SIGNALS = Object.freeze({
  status: "provisional", // season1-tasks-v1 — owner-approved table, provisional until launch
  policyVersion: "signals-policy-v3",
  tasksVersion: POINTS_TASKS_POLICY.version,
  apiBase: "https://onmx-gamification-claims.onmx.workers.dev",
  // Share links: <referralLinkBase><handle>. Worker route on workers.dev until onchainmatrix.com/referral/* is routed to it.
  referralLinkBase: "https://onmx-gamification-claims.onmx.workers.dev/referral/",
  basePoints: Object.freeze({ ...POINTS_TASKS_POLICY.legacyV2Points, ...POINTS_TASKS_POLICY.claimPoints }),
  types: SEASON1_TASK_IDS,
  legacyV2Types: Object.freeze(Object.keys(POINTS_TASKS_POLICY.legacyV2Points)),
  omHandles: OM_HANDLES,
  tierMultiplier: Object.freeze({ accepted: 1, strong: 1, outstanding: 1 }),
  outcomeBonus: Object.freeze({ targetEngaged: POINTS_TASKS_POLICY.targetEngagementBonus }),
  bonusAppliesTo: POINTS_TASKS_POLICY.targetEngagementAppliesTo,
  bonusCapPerSignal: POINTS_TASKS_POLICY.targetEngagementBonus,
  legacy: LEGACY_SIGNALS_V1,
  // 13 = 8 daily claim slots (6 tasks × 1 + reply_non_om × 2) + 5 once tasks, so a player can finish everything on day 1.
  maxSubmissionsPerDay: 13,
  maxPendingTotal: 30,
  maxClaimsPerTargetAccountPerDay: POINTS_TASKS_POLICY.claimLimits.perTargetAccountPerDay,
  topics: Object.freeze(["rwa", "bnb", "treasury", "defi", "stablecoin", "credit", "macro", "tokenomics", "data", "other"])
});

/** Points for one approved claim (pure). Unknown type/tier ⇒ 0. Mirrors Worker signalBaseCredits + signalBonusCredits. */
export function signalCredits(type, tier, outcomes = {}, sig = SIGNALS) {
  if (!sig.tierMultiplier[tier]) return 0;
  const o = outcomes || {};
  const flat = sig.basePoints[type];
  if (flat) {
    let bonus = 0;
    if (sig.bonusAppliesTo.includes(type)) for (const [k, v] of Object.entries(sig.outcomeBonus)) if (o[k] === true) bonus += v;
    return flat * sig.tierMultiplier[tier] + Math.min(bonus, sig.bonusCapPerSignal);
  }
  const L = sig.legacy, lb = L.basePoints[type], lm = L.tierMultiplier[tier];
  if (!lb || !lm) return 0;
  let bonus = 0;
  for (const [k, v] of Object.entries(L.outcomeBonus)) if (o[k] === true) bonus += v;
  return lb * lm + Math.min(bonus, L.bonusCapPerSignal);
}
/** Alias with the unit in the name. */
export const signalPoints = signalCredits;

/** Map an APPROVED Worker signal to an engine task row (claim points only; bonuses/referrals are separate ledger rows). */
export function signalToTask({ account, type, tier, date, status }, sig = SIGNALS) {
  if (status !== "approved") return null;
  if (sig.basePoints[type] && sig.tierMultiplier[tier]) return { account, type: "signal_" + type, effort: sig.tierMultiplier[tier], date };
  const lm = sig.legacy.tierMultiplier[tier];
  if (sig.legacy.basePoints[type] && lm) return { account, type: "signal_" + type, effort: lm, date };
  return null;
}

/**
 * How to Play display labels. Task tiles come from howToPlayTasks() (src/points-tasks.js); do not hardcode values here,
 * and do not treat this object as a second scoring source — Worker policy.js stays authoritative.
 */
export const HOW_TO_PLAY = Object.freeze({
  inviteTitle: "Invite a friend",
  pendingTag: "Pending owner decision",
  provisionalNote: "Task values and rules are provisional.",
  tierLabels: Object.freeze({ accepted: "Accepted", strong: "Strong", outstanding: "Outstanding" }),
  outcomeLabels: Object.freeze({ targetEngaged: "Target replied to or quoted your reply" })
});

/** Public prize line (owner decision Nov 13 2026). Single place to edit the visible prize copy. Never pair with a Credits→airdrop rate. */
export const PRIZE_COPY = "Season 1 prize: $600 paid in BNB — $300 / $200 / $100 for the top 3. Every payout is approved manually by the owner before it is sent.";

/**
 * Retained season definitions for Results history + cumulative Championship.
 * SEASON above is the active/editable current season; prior seasons are appended here when closed.
 * Do not invent future seasons — only configured entries. Static Pages derives views at load time.
 * status: "upcoming" | "active" | "completed" (derived from now vs start/end at runtime if omitted).
 * results: optional retained top rows [{account, handle, score, seasonPoints}] after a season closes with real data.
 * Empty/all-zero fixtures must NOT be treated as winners (see seasonStandings).
 */
export const SEASON_HISTORY = Object.freeze([
  Object.freeze({
    number: 1,
    start: SEASON.start,
    end: SEASON.end,
    timeZone: SEASON.timeZone,
    // No retained final results yet — Season 1 has not closed; UI shows sample preview only.
    results: null
  })
]);

export function seasonStatus(def, nowMs = Date.now()) {
  const a = toInstantMs(def.start), b = toInstantMs(def.end), t = nowMs;
  if (t < a) return "upcoming";
  if (t >= b) return "completed";
  return "active";
}

/** Completed seasons only (now >= end), newest first. */
export function completedSeasons(history = SEASON_HISTORY, nowMs = Date.now()) {
  return history.filter(s => seasonStatus(s, nowMs) === "completed").sort((x, y) => y.number - x.number);
}

/**
 * Cumulative championship: SUM of retained per-season points across seasons played.
 * Skipping a season adds 0 (no penalty/decay). Referral/airdrop credits excluded.
 * Only counts seasons with real retained results (non-null, with positive seasonPoints somewhere).
 */
export function cumulativeChampionship(history = SEASON_HISTORY, nowMs = Date.now()) {
  const totals = new Map();
  for (const s of history) {
    if (seasonStatus(s, nowMs) !== "completed") continue;
    const rows = s.results;
    if (!Array.isArray(rows) || !rows.length) continue;
    if (!rows.some(r => (Number(r.seasonPoints) || 0) > 0)) continue; // ignore all-zero empty fixtures
    for (const r of rows) {
      const id = String(r.account || "");
      if (!id) continue;
      const cur = totals.get(id) || { account: id, handle: r.handle || id.replace(/^@/, ""), points: 0, seasonsPlayed: 0 };
      cur.points += Number(r.seasonPoints) || 0;
      cur.seasonsPlayed += 1;
      if (r.handle) cur.handle = r.handle;
      totals.set(id, cur);
    }
  }
  const standings = [...totals.values()].filter(r => r.points > 0).sort((a, b) => b.points - a.points || String(a.account).localeCompare(String(b.account)));
  standings.forEach((r, i) => { r.rank = i + 1; });
  return standings;
}


// Signal tasks + legacy tasks (legacy kept so old fixtures/sim still score). All values are POINTS.
const TASK_WEIGHTS = Object.freeze(Object.fromEntries([...SEASON.legacyTasks, ...SEASON.legacySignalTasks, ...SEASON.tasks].map(t => [t.id, t.points])));

export const CONFIG = Object.freeze({
  version: "provisional-0.1 (UNAPPROVED)",
  MAX_VALUE: 1e12,
  // Derived from SEASON.tasks — do not edit here; edit SEASON.tasks.
  TASK_WEIGHTS,
  ONE_TIME_TASKS: ["video_watch"],
  DECAY: { graceDays: 7, ratePerDay: 0.02 },
  SEED_BANDS: [ { minUsd: 0, mult: 1.0 }, { minUsd: 10, mult: 1.1 }, { minUsd: 1000, mult: 1.25 }, { minUsd: 10000, mult: 1.5 }, { minUsd: 100000, mult: 2.0 } ],
  // LEGACY (5 Nov brainstorm): % of referee base energy, L1 10% / L2 5%, 30/60-day gates. NOT the Season 1 model.
  // Kept only for the old engine helper referralEnergy() + sim.
  REFERRAL: { legacy: true, levels: [0.10, 0.05] },
  // LEGACY flat model (owner approved Nov 13 2026, replaced Nov 14 by tiered points, then Nov 18 by REFERRAL_POLICY referral-pct-v1).
  REFERRAL_FLAT: { legacy: true, l1Credits: 10, l2Credits: 5, capQualifiedPerSeason: 20, qualifyOn: "first_approved_signal", scope: "lifetime_only" },
  REFERRAL_TIERS: REFERRAL_POLICY,
  REFERRAL_POLICY,
  GATES: [ { day: 30, share: 0.5 }, { day: 60, share: 0.5 } ],
  // Sample/sim race placement points (internal engine helper only; not a public championship rule — ranking method PENDING).
  PLACEMENT_POINTS: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1],
  // Next-round head start REMOVED (owner decision Dec 1 2026). Empty table ⇒ engine headStart() is always 0.
  HEADSTART: { placement: [] },
  // Season-end conversion: 100 points = 1 Credit. Not an airdrop/token rate. Key name kept for compatibility.
  POINTS_PER_BATTERY: 100,
  TREASURY_CURVE: { floor: 100, pct: 0.01, cap: 100000 },
  CLASSES: [ { min: 2000, name: "Architect" }, { min: 1200, name: "Node" }, { min: 600, name: "Verifier" }, { min: 1, name: "Signal" }, { min: 0, name: "Unranked" } ],
  VISIBILITY: "UNDECIDED",
  BOARD_SIZE: 100,
});

/** Parse season/task instants. Date-only YYYY-MM-DD ⇒ that calendar day at noon -05:00 (EST). */
export function toInstantMs(iso) {
  const s = String(iso ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + "T12:00:00-05:00");
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error("bad date: " + iso);
  return t;
}

/** Half-open window [from, to) in real milliseconds. */
export function inHalfOpenWindow(iso, from, to) {
  const t = toInstantMs(iso);
  if (from != null && from !== "" && t < toInstantMs(from)) return false;
  if (to != null && to !== "" && t >= toInstantMs(to)) return false;
  return true;
}

/**
 * PROVISIONAL treasury deposit points (sqrt-v1): 5 × √USD, 2dp, capped at 250 per player per season.
 * Never uses Seed multipliers. Points, not Credits.
 */
export function treasuryBuyPoints(usd, season = SEASON) {
  const tb = season.treasuryBuy || {};
  const cap = Number(tb.capPoints) || 0;
  const coefficient = Number(tb.coefficient) || 0;
  if (!(cap > 0) || !(coefficient > 0)) return 0;
  return depositPoints(usd, { deposit: { coefficient, capPointsPerSeason: cap } });
}

/** Proposed prize growth in USD (not BNB): growthPct × cumulativeRaisedUsd. */
export function proposedPrizeGrowthUsd(cumulativeRaisedUsd, season = SEASON) {
  const pct = Number(season.prizes?.growthPctOfRaisedUsd) || 0;
  const raised = Number(cumulativeRaisedUsd);
  if (!Number.isFinite(raised) || raised <= 0 || pct <= 0) return 0;
  return Math.round(raised * pct * 100) / 100;
}

/**
 * Freeze a buy-in claim snapshot at purchase time (pure; no I/O).
 * pointsAtPurchase is locked; later formula/config edits must not rewrite this object.
 * Additional same-season purchases should call queueTreasuryBuyForNextSeason instead of mutating this claim.
 */
export function freezeTreasuryBuyClaim({
  seasonNumber,
  canonicalHandle,
  purchaseTxId,
  amountUsd,
  purchaseAt,
  season = SEASON
}) {
  const handle = String(canonicalHandle || "");
  const tx = String(purchaseTxId || "").trim();
  const usd = Number(amountUsd);
  if (!handle || !tx || !Number.isFinite(usd) || usd <= 0) {
    return { ok: false, error: "invalid claim fields" };
  }
  const points = treasuryBuyPoints(usd, season);
  return {
    ok: true,
    claim: Object.freeze({
      season: Number(seasonNumber),
      canonicalHandle: handle,
      purchaseTxId: tx,
      amountUsd: usd,
      formulaVersion: season.treasuryBuy?.formulaVersion || "unknown",
      pointsAtPurchase: points,
      purchaseAt: purchaseAt || null,
      status: "proposed-fixture", // not production-enforced
      scoringApplied: false // ranking integration not live
    })
  };
}

/**
 * Policy assumption (PROPOSED): a further purchase while a season claim already exists
 * does not increase that season's points; it queues a distinct claim for nextSeasonNumber.
 */
export function queueTreasuryBuyForNextSeason({
  existingClaim,
  nextSeasonNumber,
  purchaseTxId,
  amountUsd,
  purchaseAt,
  season = SEASON
}) {
  if (!existingClaim || existingClaim.purchaseTxId === String(purchaseTxId || "").trim()) {
    return { ok: false, error: "duplicate or missing prior claim" };
  }
  if (Number(nextSeasonNumber) <= Number(existingClaim.season)) {
    return { ok: false, error: "next season must be greater than current claim season" };
  }
  return freezeTreasuryBuyClaim({
    seasonNumber: nextSeasonNumber,
    canonicalHandle: existingClaim.canonicalHandle,
    purchaseTxId,
    amountUsd,
    purchaseAt,
    season
  });
}

/** Season cap check: sum of frozen pointsAtPurchase for one handle in one season, capped at capPoints. */
export function seasonBuyPointsTotal(claims, canonicalHandle, seasonNumber, season = SEASON) {
  const cap = Number(season.treasuryBuy?.capPoints) || 0;
  const h = String(canonicalHandle || "");
  const sn = Number(seasonNumber);
  let sum = 0;
  for (const c of claims || []) {
    if (!c || c.canonicalHandle !== h || Number(c.season) !== sn) continue;
    sum += Number(c.pointsAtPurchase) || 0;
  }
  return Math.min(cap, Math.round(sum * 100) / 100);
}

