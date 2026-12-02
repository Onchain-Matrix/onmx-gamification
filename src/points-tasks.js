/**
 * season1-tasks-v1 — Season 1 locked task table in POINTS (owner approved handoff Dec 2 2026; replaces points-tasks-v1).
 * Shared by the public UI (src/config.js, How to Play) and the Worker (worker/src/signals/policy.js).
 * The Worker stays authoritative for granted points. The 12 tasks live in src/season1-tasks.js.
 *
 * Units: every task value is in POINTS. Points rank the current season. At season end, points convert to Credits
 * at 100 points = 1 Credit. Task rewards are never shown in Credits.
 */
import { SEASON1_TASKS, SEASON1_POINTS, SEASON1_TASKS_VERSION, capLabel, maxDailyClaims } from "./season1-tasks.js";
import { referralScopeCopy, referralCreditsMultiplierCopy } from "./referral-tiers.js";

export const POINTS_TASKS_POLICY = Object.freeze({
  version: SEASON1_TASKS_VERSION,
  status: "provisional",
  pointsPerCredit: 100,
  // Flat points for one APPROVED claim (12 Season 1 tasks). Reviewer tiers (accepted / strong / outstanding) never multiply.
  claimPoints: SEASON1_POINTS,
  // points-tasks-v1 "reply to a target" (10) — no longer submittable; kept so rows submitted before the cutover still score.
  legacyV2Points: Object.freeze({ reply: 10 }),
  // Legacy bonus on a points-tasks-v1 reply when the TARGET account replied to / quoted it. Not part of the Season 1 table.
  targetEngagementBonus: 25,
  targetEngagementAppliesTo: Object.freeze(["reply"]),
  // Notifications task: retired from the Season 1 table (kept for reference, not claimable).
  notificationsPoints: 5,
  notificationsStatus: "pending",
  // Treasury deposit (PROPOSED, not in the Season 1 table, no verified deposit feed live): 5 × √USD, cap 250 points / season.
  deposit: Object.freeze({ coefficient: 5, capPointsPerSeason: 250, formulaVersion: "sqrt-v1" }),
  // Rule floors for non-OM reply targets (Referee checks; X data needed to verify automatically).
  targetFloors: Object.freeze({ minFollowers: 10000, minAccountAgeMonths: 3, topics: Object.freeze(["crypto", "web3", "ONMX"]) }),
  // Per-task caps live on each task (once / perDay). perTargetAccountPerDay applies to replies on non-OM accounts.
  claimLimits: Object.freeze({ perReply: 1, perTargetAccountPerDay: 1, maxDailyClaims: maxDailyClaims() }),
});

/** Round to 2 decimals. */
const r2 = (x) => Math.round(x * 100) / 100;

/**
 * Treasury deposit points for the USD a player deposited this season (cumulative, so splitting a deposit never pays more):
 * 5 × √USD, rounded to 2 decimals, capped at 250. Non-finite / ≤ 0 ⇒ 0.
 */
export function depositPoints(usdThisSeason, p = POINTS_TASKS_POLICY) {
  const x = Number(usdThisSeason);
  const { coefficient, capPointsPerSeason } = p.deposit;
  if (!Number.isFinite(x) || x <= 0) return 0;
  const raw = coefficient * Math.sqrt(x);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(capPointsPerSeason, r2(raw));
}

/** USD at which the season cap is reached ((cap / coefficient)²; 2,500 for 250 / 5). */
export function depositCapUsd(p = POINTS_TASKS_POLICY) {
  const { coefficient, capPointsPerSeason } = p.deposit;
  return (capPointsPerSeason / coefficient) ** 2;
}

/** Season-end conversion: points → Credits at 100 points = 1 Credit (2 decimals). */
export function pointsToCredits(points, p = POINTS_TASKS_POLICY) {
  const x = Number(points);
  if (!Number.isFinite(x) || x <= 0) return 0;
  return r2(x / p.pointsPerCredit);
}

const fmtN = (n) => Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });

/**
 * Public How to Play tiles (display): the 12 Season 1 tasks. Rewards are labelled in points only.
 * status: "active" for every Season 1 task (all waves open the whole season).
 */
export function howToPlayTasks(tasks = SEASON1_TASKS) {
  return Object.freeze(tasks.map((t) => Object.freeze({
    id: t.id, wave: t.wave, category: t.category, label: t.label, reward: `${fmtN(t.points)} points`, status: "active",
    cap: capLabel(t), stayUntilSeasonEnd: !!t.stayUntilSeasonEnd,
    sub: capLabel(t) + (t.stayUntilSeasonEnd ? " · stay until season end" : ""),
    desc: t.desc,
  })));
}

/** Public rule lines (display). */
export function howToPlayRules(p = POINTS_TASKS_POLICY) {
  const f = p.targetFloors;
  return Object.freeze({
    registration: "Your X handle is tied to your game profile. Claims count only for posts and actions from that handle. Link your X account and wallet before payout.",
    targets: `For replies to non-OM posts, the account you reply to must have ${fmtN(f.minFollowers)}+ followers, be at least ${f.minAccountAgeMonths} months old, and be relevant to crypto, web3, or ONMX.`,
    threadDistinct: "Replies to a thread must come from distinct accounts.",
    wavesOpen: "All three waves are open for the whole season. Wave tabs are only for navigation.",
    claimLimits: Object.freeze([
      "Once tasks count one time per season. Daily tasks reset every UTC day.",
      "Replies to non-OM posts: two a day, each on a different account.",
      "Pinned posts and the $ONMX bio tag must stay until the season ends.",
      "No near-duplicate posts or replies. Reworded copies are rejected.",
    ]),
    referee: "The Referee reviews every claim and runs fake-account checks for fake, bought, or coordinated accounts. Flagged claims are rejected with a reason, and repeat offenders lose their points.",
  });
}

/** Season-end model copy. The ONLY public places Credits appear: the conversion and the championship explanation. */
export function pointsModelCopy(p = POINTS_TASKS_POLICY) {
  return {
    season: "Points rank you in the current season.",
    conversion: `At the end of each season, your points convert to Credits at ${fmtN(p.pointsPerCredit)} points = 1 Credit.`,
    referral: `${referralScopeCopy()} ${referralCreditsMultiplierCopy()}`,
    championship: "Credits accumulate across seasons for the championship. Any later swap of Credits for tokens is provisional and not guaranteed.",
  };
}
