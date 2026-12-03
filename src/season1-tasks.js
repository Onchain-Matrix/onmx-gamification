/**
 * season1-tasks-v1 — Season 1 locked task table (owner approved handoff, Dec 2 2026; DRAFT_HANDOFF.md / season1-tasks.js).
 * Shared by the public UI (src/config.js, index.html, src/signals-ui.js, review.html) and the Worker
 * (worker/src/signals/policy.js + handlers.js). The Worker stays authoritative for granted points.
 *
 * - Every task is FLAT points for one approved claim, tracked by the Referee (reviewer approval required).
 * - All three waves stay OPEN for the whole season. Wave tabs are navigation only (no locking, no unlock dates).
 * - Caps: "once" = once per player per season; "daily" = perDay claims per player per UTC day.
 *   reply_non_om allows 2 per UTC day, each on a DIFFERENT target account.
 * - Units: points rank the season (leaderboard / BNB prize). Points convert to Credits at 100 points = 1 Credit.
 *   Credits accumulate across seasons for the championship and are swapped for tokens after all seasons.
 */

export const SEASON1_TASKS_VERSION = "season1-tasks-v1";

/** Onchain Matrix X handle(s) (canonical lowercase). Targets of *_om tasks must be posts by one of these. */
export const OM_HANDLES = Object.freeze(["onchain_matrix"]);

export const WAVES = Object.freeze([
  Object.freeze({ id: 1, label: "Wave 1", title: "Set up your profile" }),
  Object.freeze({ id: 2, label: "Wave 2", title: "Create and engage" }),
  Object.freeze({ id: 3, label: "Wave 3", title: "Amplify" }),
]);

/**
 * requiresLink (derived from proof.signal): true ⇒ the player submits a link to their own post; false ⇒ ACCOUNT-VERIFIED task
 *   (pin, bio, follow, like, repost): no link is asked for or stored, and the Referee checks the player's X account/timeline directly.
 * proof.signal: "required" ⇒ a link to the player's own post (x.com/<player>/status/…); "none" ⇒ no own-post link.
 * proof.target: "om_post" ⇒ link to an Onchain Matrix post; "non_om_post" ⇒ link to someone else's post (not OM, not you);
 *               "none" ⇒ no target link (the Referee checks the profile directly).
 */
const T = (o) => Object.freeze({ trackedByReferee: true, stayUntilSeasonEnd: false, distinctTargets: false, ...o, requiresLink: o.proof.signal === "required", proof: Object.freeze(o.proof) });
export const SEASON1_TASKS = Object.freeze([
  // Wave 1
  T({ id: "pin_post", wave: 1, category: "Extension", label: "Pin an OM post", points: 25, cap: "once", perDay: null, stayUntilSeasonEnd: true,
    proof: { signal: "none", target: "none" },
    desc: "Pin an Onchain Matrix post to your X profile. It must stay pinned until the season ends." }),
  T({ id: "bio_tag", wave: 1, category: "Extension", label: "Add $ONMX to your bio", points: 20, cap: "once", perDay: null, stayUntilSeasonEnd: true,
    proof: { signal: "none", target: "none" },
    desc: "Add $ONMX to your X bio. It must stay in your bio until the season ends." }),
  T({ id: "meme", wave: 1, category: "Extension", label: "Meme / image / video", points: 30, cap: "once", perDay: null,
    proof: { signal: "required", target: "none" },
    desc: "Post an original meme, image or video about Onchain Matrix from your own account." }),
  T({ id: "follow_om", wave: 1, category: "Foundation", label: "Follow Onchain Matrix", points: 3, cap: "once", perDay: null,
    proof: { signal: "none", target: "none" },
    desc: "Follow @Onchain_Matrix on X." }),
  // Wave 2
  T({ id: "orig_post", wave: 2, category: "Original creation", label: "Original ONMX post", points: 15, cap: "daily", perDay: 1,
    proof: { signal: "required", target: "none" },
    desc: "Write an original post about Onchain Matrix in your own words." }),
  T({ id: "thread", wave: 2, category: "Original creation", label: "Start a thread", points: 20, cap: "once", perDay: null,
    proof: { signal: "required", target: "none" },
    desc: "Start an original thread about Onchain Matrix. Link the first post of the thread." }),
  T({ id: "quote_om", wave: 2, category: "Brand engagement", label: "Quote an OM post", points: 10, cap: "daily", perDay: 1,
    proof: { signal: "required", target: "om_post" },
    desc: "Quote an Onchain Matrix post and add your own take." }),
  T({ id: "reply_om", wave: 2, category: "Brand engagement", label: "Reply to an OM post", points: 10, cap: "daily", perDay: 1,
    proof: { signal: "required", target: "om_post" },
    desc: "Reply to an Onchain Matrix post with something useful. Counts once the Referee accepts the reply." }),
  // Wave 3
  T({ id: "reply_non_om", wave: 3, category: "Amplification", label: "Reply to a relevant non-OM post", points: 10, cap: "daily", perDay: 2, distinctTargets: true,
    proof: { signal: "required", target: "non_om_post" },
    desc: "Reply to a relevant post from another account and bring Onchain Matrix in where it fits. Two a day, on different accounts." }),
  T({ id: "like_om", wave: 3, category: "Brand engagement", label: "Like an OM post", points: 3, cap: "daily", perDay: 1,
    proof: { signal: "none", target: "none" },
    desc: "Like an Onchain Matrix post." }),
  T({ id: "repost_om", wave: 3, category: "Brand engagement", label: "Repost an OM post", points: 8, cap: "daily", perDay: 1,
    proof: { signal: "none", target: "none" },
    desc: "Repost an Onchain Matrix post." }),
  T({ id: "translate_post", wave: 3, category: "Extension", label: "Translate a key post", points: 15, cap: "daily", perDay: 1,
    proof: { signal: "required", target: "om_post" },
    desc: "Translate a key Onchain Matrix post into another language and post it from your account." }),
]);

/** Shown instead of a link field on account-verified tasks (requiresLink === false). */
export const ACCOUNT_VERIFIED_NOTE = "Verified directly on your X account by the Referee — no link needed.";
export const SEASON1_TASK_IDS = Object.freeze(SEASON1_TASKS.map((t) => t.id));
export const SEASON1_TASK_BY_ID = Object.freeze(Object.fromEntries(SEASON1_TASKS.map((t) => [t.id, t])));
/** { id: points } for the 12 Season 1 tasks. */
export const SEASON1_POINTS = Object.freeze(Object.fromEntries(SEASON1_TASKS.map((t) => [t.id, t.points])));

export function tasksForWave(wave, tasks = SEASON1_TASKS) {
  return tasks.filter((t) => t.wave === Number(wave));
}

/** Short cap label for UI, e.g. "Once", "1/day", "2/day (different accounts)". */
export function capLabel(t) {
  if (t.cap === "once") return "Once";
  return `${t.perDay}/day${t.distinctTargets ? " (different accounts)" : ""}`;
}

/** Max claims per UTC day across all daily tasks (8 = 6 × 1 + reply_non_om × 2). */
export function maxDailyClaims(tasks = SEASON1_TASKS) {
  return tasks.filter((t) => t.cap === "daily").reduce((s, t) => s + t.perDay, 0);
}
/** Once-per-season task points (98). */
export function oncePointsTotal(tasks = SEASON1_TASKS) {
  return tasks.filter((t) => t.cap === "once").reduce((s, t) => s + t.points, 0);
}
/** Max daily points (81 = 15 + 10 + 10 + 2 × 10 + 3 + 8 + 15). */
export function dailyPointsMax(tasks = SEASON1_TASKS) {
  return tasks.filter((t) => t.cap === "daily").reduce((s, t) => s + t.points * t.perDay, 0);
}
/** Single-player task ceiling for a number of daily-reset days. */
export function maxTaskPoints(days, tasks = SEASON1_TASKS) {
  return oncePointsTotal(tasks) + dailyPointsMax(tasks) * Math.max(0, Math.floor(Number(days) || 0));
}

/** Number of UTC calendar dates touched by [startMs, endMs) — the number of daily-cap resets a player can use. */
export function utcDatesTouched(startMs, endMs) {
  const d0 = Date.UTC(new Date(startMs).getUTCFullYear(), new Date(startMs).getUTCMonth(), new Date(startMs).getUTCDate());
  const last = endMs - 1;
  const d1 = Date.UTC(new Date(last).getUTCFullYear(), new Date(last).getUTCMonth(), new Date(last).getUTCDate());
  return Math.round((d1 - d0) / 864e5) + 1;
}

/**
 * Seven standardized reject reason codes (draft from the Referee rules; owner review pending).
 * signals.reject_reason stores the code; players and reviewers see player_message.
 */
export const REJECT_REASONS = Object.freeze([
  Object.freeze({ code: "greeting_only", label: "Greeting-only reply (e.g. \"GM\", \"hello\")",
    playerMessage: "Not approved: greeting-only replies like \"GM\" or \"hello\" don't count. Add something useful to the conversation." }),
  Object.freeze({ code: "emoji_only", label: "Emoji-only or reaction-only reply",
    playerMessage: "Not approved: emoji-only or reaction-only replies don't count. Write a reply in your own words." }),
  Object.freeze({ code: "copied_line", label: "Copy-pasted or template line",
    playerMessage: "Not approved: this looks copy-pasted or templated. Rewrite it in your own words." }),
  Object.freeze({ code: "engagement_bait", label: "Bait question with no real substance",
    playerMessage: "Not approved: engagement bait with no real substance doesn't count. Share a real point or question." }),
  Object.freeze({ code: "coordinated_duplicate", label: "Identical or near-identical text across accounts",
    playerMessage: "Not approved: the same or nearly the same text was posted from several accounts. Coordinated posting isn't allowed." }),
  Object.freeze({ code: "off_topic_or_unverified", label: "Off-topic, missing proof, or unverifiable action",
    playerMessage: "Not approved: the post is off-topic or the Referee couldn't verify the action from the link you sent. Check the link and try again." }),
  Object.freeze({ code: "cap_or_duplicate", label: "Task cap reached or duplicate link already submitted",
    playerMessage: "Not approved: you already reached the limit for this task, or this link was already submitted." }),
]);
export const REJECT_CODES = Object.freeze(REJECT_REASONS.map((r) => r.code));
const REJECT_BY_CODE = Object.freeze(Object.fromEntries(REJECT_REASONS.map((r) => [r.code, r])));

export function isRejectCode(code) {
  return Object.prototype.hasOwnProperty.call(REJECT_BY_CODE, String(code || ""));
}
/** Player-facing message for a stored reject_reason. Legacy free-text reasons are returned as-is. */
export function rejectMessage(stored) {
  const s = String(stored ?? "");
  if (!s) return null;
  if (isRejectCode(s)) return REJECT_BY_CODE[s].playerMessage;
  return s;
}
export function rejectLabel(code) {
  return isRejectCode(code) ? REJECT_BY_CODE[code].label : null;
}
