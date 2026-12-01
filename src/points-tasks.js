/**
 * points-tasks-v1 — PROVISIONAL task list (owner-reviewed Nov 13 2026 list, rebuilt in POINTS; owner approved to ship Dec 1 2026; values still labelled provisional publicly).
 * Shared by the public UI (src/config.js, How to Play) and the Worker (worker/src/signals/policy.js).
 * The Worker stays authoritative for granted points.
 *
 * Units: every task value is in POINTS. Points rank the current season. At season end, points convert to Credits
 * at 100 points = 1 Credit. Task rewards are never shown in Credits.
 */
export const POINTS_TASKS_POLICY = Object.freeze({
  version: "points-tasks-v1",
  status: "provisional",
  pointsPerCredit: 100,
  // Flat points for one APPROVED claim. Reviewer tiers (accepted / strong / outstanding) no longer multiply these.
  claimPoints: Object.freeze({ reply: 10, thread: 50 }),
  // Bonus on a reply when the TARGET account replies to or quotes the player's reply (anyone else doesn't count).
  targetEngagementBonus: 25,
  targetEngagementAppliesTo: Object.freeze(["reply"]),
  // Notifications task: value shown, but PENDING owner decision — not claimable.
  notificationsPoints: 5,
  notificationsStatus: "pending",
  // Treasury deposit: 5 × √(USD deposited this season), capped at 250 points per player per season.
  deposit: Object.freeze({ coefficient: 5, capPointsPerSeason: 250, formulaVersion: "sqrt-v1" }),
  // Rule floors for target accounts (reviewer / Referee checks; X data needed to verify automatically).
  targetFloors: Object.freeze({ minFollowers: 10000, minAccountAgeMonths: 3, topics: Object.freeze(["crypto", "web3", "ONMX"]) }),
  claimLimits: Object.freeze({ perReply: 1, perTargetAccountPerDay: 1 }),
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
 * Public How to Play tiles (display). Rewards are labelled in points only.
 * status: "active" | "pending" (pending ⇒ grey "Pending owner decision" tag, not claimable).
 */
export function howToPlayTasks(p = POINTS_TASKS_POLICY) {
  const d = p.deposit;
  return Object.freeze([
    Object.freeze({ id: "reply", label: "Reply to a target", reward: `${fmtN(p.claimPoints.reply)} points`, status: "active",
      desc: "Reply to a qualifying target account with something useful, in your own words. Mention @Onchain_Matrix only when it fits." }),
    Object.freeze({ id: "target_engagement", label: "Target engagement bonus", reward: `+${fmtN(p.targetEngagementBonus)} points`, status: "active",
      desc: "Added to your reply when the target account itself replies to or quotes your reply. Engagement from anyone else doesn't count." }),
    Object.freeze({ id: "thread", label: "Qualifying thread", reward: `${fmtN(p.claimPoints.thread)} points`, status: "active",
      desc: "An original thread about Onchain Matrix that passes review. Replies to it must come from distinct accounts." }),
    Object.freeze({ id: "notifications", label: "Notifications task", reward: `${fmtN(p.notificationsPoints)} points`, status: p.notificationsStatus,
      desc: "Turn on notifications for @Onchain_Matrix. Not claimable until the owner decides." }),
    Object.freeze({ id: "treasury_deposit", label: "Treasury deposit", reward: `${fmtN(d.coefficient)} × √(USD deposited) points`, status: "active",
      sub: `Capped at ${fmtN(d.capPointsPerSeason)} points per season`,
      desc: `Points grow with the square root of the USD you deposit during the season, up to ${fmtN(d.capPointsPerSeason)} points per season (reached at $${fmtN(depositCapUsd(p))}). Deposits are verified before points count.` }),
  ]);
}

/** Public rule lines (display). pending ⇒ shown with the "Pending owner decision" tag. */
export function howToPlayRules(p = POINTS_TASKS_POLICY) {
  const f = p.targetFloors;
  return Object.freeze({
    registration: "Your X handle is tied to your game profile. Claims count only for posts from that handle. Link your X account and wallet before payout.",
    targets: `The account you reply to must have ${fmtN(f.minFollowers)}+ followers, be at least ${f.minAccountAgeMonths} months old, and be relevant to crypto, web3, or ONMX.`,
    threadDistinct: "Replies to a qualifying thread must come from distinct accounts.",
    impressionsPending: "Impressions from outside your follower base: rule pending owner decision.",
    claimLimits: Object.freeze([
      "One claim per reply.",
      "One claim per target account per day.",
      "No near-duplicate replies. Reworded copies are rejected.",
    ]),
    referee: "The Referee reviews every claim and runs fake-account checks for fake, bought, or coordinated accounts. Flagged claims are rejected, and repeat offenders lose their points.",
  });
}

/** Season-end model copy. The ONLY public places Credits appear: the conversion and the championship explanation. */
export function pointsModelCopy(p = POINTS_TASKS_POLICY) {
  return {
    season: "Points rank you in the current season.",
    conversion: `At the end of each season, your points convert to Credits at ${fmtN(p.pointsPerCredit)} points = 1 Credit.`,
    championship: "Credits accumulate across seasons for the championship and are swapped for tokens after all seasons.",
  };
}
