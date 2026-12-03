/**
 * Matrix Signals + server-side referral UI (client). Rendered only when PUBLIC_UI.signals / PUBLIC_UI.referral are true,
 * or in owner preview (?preview=signals + admin token verified against the Worker, kept in this tab only).
 * Points come only from reviewer approval in the Worker; this client never computes or stores awards.
 */
import { referralPanelCopy } from "./referral-tiers.js";
import { SEASON1_TASKS, SEASON1_TASK_BY_ID, WAVES, ACCOUNT_VERIFIED_NOTE, capLabel, rejectMessage } from "./season1-tasks.js";

const PLAYER_KEY = "onmx_player_v1";
const PREVIEW_KEY = "onmx_admin_preview";
const REF_KEY = "onmx_pending_ref";
const REF_LINK_KEY = "onmx_ref_link_v1"; // signed token from a /referral/<handle> link, kept 30 days (localStorage)
const REF_LINK_MAX_MS = 30 * 864e5;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// season1-tasks-v1: the 12 Season 1 tasks can be submitted (grouped by wave; all waves open). Legacy labels kept to display older rows.
const SUBMIT_TYPES = Object.fromEntries(SEASON1_TASKS.map((t) => [t.id, t.label]));
const TYPE_LABEL = { ...SUBMIT_TYPES, reply: "Reply to a target", quote: "Quote post", connect: "Connect", discover: "Discover", standalone: "Standalone post" };
/** Placeholders for the post-link tasks (own post link / target post link). */
const SIGNAL_PLACEHOLDER = {
  meme: "Link to your meme post", orig_post: "Link to your post", thread: "Link to the first post of your thread",
  quote_om: "Link to your quote post", reply_om: "Link to your reply", reply_non_om: "Link to your reply", translate_post: "Link to your translated post",
};
/**
 * Proof fields per task: which links the form asks for (mirrors worker validateSubmission).
 * Account-verified tasks (requiresLink false: pin, bio, follow, like, repost) get no link inputs, only a one-line note.
 */
export function taskFormSpec(type) {
  const t = SEASON1_TASK_BY_ID[type];
  if (!t) return null;
  const sig = t.requiresLink;
  const tgt = sig ? t.proof.target : "none";
  return {
    type, label: t.label, points: t.points, cap: capLabel(t), stay: !!t.stayUntilSeasonEnd,
    accountVerified: !sig,
    signal: sig ? { required: true, label: type === "thread" ? "First post of your thread" : type === "translate_post" ? "Your translated post" : type === "reply_om" || type === "reply_non_om" ? "Your reply link" : type === "quote_om" ? "Your quote post link" : "Your post link", placeholder: SIGNAL_PLACEHOLDER[type] || "Link to your post" } : null,
    target: tgt === "none" ? null : { required: true, label: tgt === "om_post" ? (type === "translate_post" ? "Onchain Matrix post you translated" : "Onchain Matrix post link") : "Post you replied to (another account, not Onchain Matrix)",
      placeholder: tgt === "om_post" ? "https://x.com/Onchain_Matrix/status/…" : "https://x.com/<other account>/status/…" },
    note: sig ? "" : ACCOUNT_VERIFIED_NOTE,
  };
}
export function taskOptionsHtml() {
  return WAVES.map((w) => `<optgroup label="${esc(w.label)} — ${esc(w.title)}">${SEASON1_TASKS.filter((t) => t.wave === w.id)
    .map((t) => `<option value="${t.id}">${esc(t.label)} · ${t.points} points · ${esc(capLabel(t))}</option>`).join("")}</optgroup>`).join("");
}
/** Player-facing text for a rejected claim: standardized code message, else the stored reason. */
export function rejectText(s) {
  return (s && (s.rejectMessage || rejectMessage(s.rejectCode || s.rejectReason))) || "";
}
const TOPIC_LABEL = { rwa: "RWA / tokenization", bnb: "BNB Chain", treasury: "Treasury", defi: "DeFi / yield", stablecoin: "Stablecoins", credit: "Lending / credit", macro: "Macro / liquidity", tokenomics: "Protocol economics", data: "Onchain data", other: "Other" };
const ERR = {
  invalid_handle: "Enter a valid X handle (1–15 letters, numbers or _).",
  handle_taken: "That handle is already registered. If it is yours, contact the team.",
  self_referral: "You can't use your own referral link.",
  invalid_type: "Pick a task.",
  invalid_topic: "Pick a topic.",
  invalid_why: "Keep the note under 280 characters.",
  invalid_signal_url: "Signal link must be an x.com post link (x.com/you/status/…).",
  signal_not_by_player: "The signal link must be a post from your registered handle.",
  target_required: "Add the post link this task needs.",
  target_not_om: "This task needs a post from @Onchain_Matrix.",
  target_is_om: "This task is for replies to other accounts. Use \"Reply to an OM post\" for Onchain Matrix posts.",
  task_cap_reached: "You already reached the limit for this task (once per season, or its daily limit). Try another task or come back after the UTC day resets.",
  season_not_started: "Season 1 hasn't started yet. Claims open at launch.",
  season_ended: "Season 1 has ended. Claims are closed.",
  invalid_target_url: "Target must be an x.com post link.",
  signal_equals_target: "Signal and target can't be the same post.",
  target_is_self: "The target should be someone else's post.",
  duplicate_signal: "That signal was already submitted.",
  duplicate_target: "You already claimed this task for that post.",
  target_daily_limit: "You already replied to that account today. Replies to non-OM posts must be on different accounts.",
  daily_limit: "Daily limit reached (13 claims per UTC day). Try again tomorrow.",
  pending_limit: "You have 30 claims waiting for review. Please wait for some to be reviewed.",
  player_unauthorized: "Player key not recognised.",
  signals_not_open: "Matrix Signals isn't open yet.",
  rate_limited: "Too many attempts. Try again later.",
};
const fmtPts = (n) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 6 });
const errText = (j, st) => ERR[j && j.error] || `Something went wrong (${esc((j && j.error) || st)}).`;

const store = {
  get(k, s = localStorage) { try { return JSON.parse(s.getItem(k) || "null"); } catch { return null; } },
  set(k, v, s = localStorage) { try { s.setItem(k, JSON.stringify(v)); } catch {} },
  del(k, s = localStorage) { try { s.removeItem(k); } catch {} },
};

export function previewRequested(search = location.search) {
  return new URLSearchParams(search).get("preview") === "signals";
}
export function readRefParam(search = location.search) {
  const r = String(new URLSearchParams(search).get("ref") || "").trim().toUpperCase();
  return /^[A-Z0-9]{8}$/.test(r) ? r : null;
}

/**
 * /referral/<handle> links redirect here with ?ref=CODE&rt=TOKEN. The Worker's own cookie can't be read from this site,
 * so the signed token is kept in localStorage until its expiry (30 days max) and sent at join; the Worker re-checks it.
 */
export function readRefTokenParam(search = location.search) {
  const t = String(new URLSearchParams(search).get("rt") || "").trim();
  const m = /^v1\.([A-Z0-9]{4,16})\.(\d{9,11})\.[0-9a-f]{32}$/.exec(t);
  return m ? { token: t, code: m[1], expMs: Number(m[2]) * 1000 } : null;
}
export function captureRefLink(search = location.search, now = Date.now(), ls = localStorage) {
  const fresh = readRefTokenParam(search);
  if (fresh && fresh.expMs > now) {
    store.set(REF_LINK_KEY, { ...fresh, expMs: Math.min(fresh.expMs, now + REF_LINK_MAX_MS) }, ls);
    return fresh;
  }
  const saved = store.get(REF_LINK_KEY, ls);
  if (saved && saved.token && Number(saved.expMs) > now) return saved;
  if (saved) store.del(REF_LINK_KEY, ls);
  return null;
}
export function referralShareLink(base, handle) {
  const h = String(handle || "").replace(/^@+/, "");
  return String(base || "") + encodeURIComponent(h);
}

function api(apiBase, adminPreview) {
  return async (path, { method = "GET", body, playerKey, bearer } = {}) => {
    const headers = {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (playerKey) headers["X-Player-Key"] = playerKey;
    if (adminPreview) headers["X-Admin-Preview"] = adminPreview;
    if (bearer) headers.Authorization = "Bearer " + bearer;
    const res = await fetch(apiBase + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "omit" });
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, ok: res.ok && json && json.ok, json };
  };
}

/** Verify an admin token for owner preview. Returns true when the Worker accepts it. */
export async function verifyPreviewToken(apiBase, token) {
  if (!token) return false;
  try { const r = await api(apiBase, null)("/v1/admin/ping", { bearer: token }); return !!r.ok; } catch { return false; }
}
export function savedPreviewToken() { return store.get(PREVIEW_KEY, sessionStorage); }
export function savePreviewToken(t) { store.set(PREVIEW_KEY, t, sessionStorage); }

/** Owner-preview gate form (only rendered with ?preview=signals). Resolves with a verified token or null. */
export function mountPreviewGate(root, apiBase, onOk) {
  root.hidden = false;
  root.innerHTML = `<h3>Owner preview</h3>
    <p class="note">Enter the admin token to preview Matrix Signals and referrals. It stays in this tab only and is never sent anywhere except the claims Worker.</p>
    <form class="s" id="pvForm" autocomplete="off"><input id="pvTok" type="password" placeholder="Admin token" aria-label="Admin token"><button class="btn" type="submit">Unlock</button></form>
    <div class="note" id="pvMsg" aria-live="polite"></div>`;
  root.querySelector("#pvForm").onsubmit = async (ev) => {
    ev.preventDefault();
    const t = root.querySelector("#pvTok").value.trim();
    const msg = root.querySelector("#pvMsg");
    msg.textContent = "Checking…";
    if (await verifyPreviewToken(apiBase, t)) { savePreviewToken(t); root.hidden = true; root.innerHTML = ""; onOk(t); }
    else msg.textContent = "Token not accepted.";
  };
}

/** Points table HTML (values from SIGNALS config; marked proposed only in preview). Rewards are labelled in points only. */
export function pointsTableHtml(SIGNALS, tasks, { preview = false } = {}) {
  const rows = tasks.map((t) => {
    const type = t.id.replace(/^signal_/, "");
    const b = (SIGNALS.basePoints || {})[type] || 0;
    return `<tr><th scope="row">${esc(t.label)}</th><td>${b} points</td></tr>`;
  }).join("");
  const ob = SIGNALS.outcomeBonus || {};
  return `<div class="sigtable-wrap"><table class="sigtable"><caption>${preview ? "Proposed " : ""}Points per approved claim</caption>
    <thead><tr><th scope="col">Task</th><th scope="col">Points</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="note">Target engagement bonus (confirmed by a reviewer): +${ob.targetEngaged} points when the target account replies to or quotes your reply. Low-effort, copy-paste, off-topic or spammy claims earn 0.</p>`;
}
/** @deprecated old name; same as pointsTableHtml. */
export const creditTableHtml = pointsTableHtml;

export function tasksListHtml(tasks) {
  return `<ul class="tasks">${tasks.map((t) => `<li><b>${esc(t.label)}</b> — ${esc(t.desc)}</li>`).join("")}</ul>`;
}

/**
 * Mount the player panel.
 * opts: { root, apiBase, SIGNALS, SEASON, showSignals, showReferral, adminPreview (token|null) }
 */
export async function mountSignalsPanel(opts) {
  const { root, apiBase, SIGNALS, SEASON, showSignals, showReferral, adminPreview } = opts;
  const call = api(apiBase, adminPreview || null);
  const preview = !!adminPreview;
  const refLink = captureRefLink();
  const urlRef = refLink ? null : readRefParam();
  if (urlRef) store.set(REF_KEY, urlRef, sessionStorage);
  const pendingRef = refLink ? refLink.code : urlRef || store.get(REF_KEY, sessionStorage);
  if (new URLSearchParams(location.search).has("rt")) {
    // Keep the token out of the address bar / shares once it is saved.
    try { const u = new URL(location.href); u.searchParams.delete("rt"); history.replaceState(null, "", u.toString()); } catch {}
  }
  root.hidden = false;
  const banner = preview ? `<p class="warnproto">Owner preview — not live. Values are proposed until approved. Rows created here are marked preview and can be purged.</p>` : "";
  let player = store.get(PLAYER_KEY);

  async function renderJoin(note = "") {
    let refLine = "";
    if (pendingRef && showReferral) {
      const r = await call(`/v1/referral/resolve?code=${encodeURIComponent(pendingRef)}`).catch(() => null);
      refLine = r && r.json && r.json.valid ? `<p class="note">Invited by <b>${esc(r.json.referrer)}</b>. Your inviter earns a share of the points from your approved signals.</p>` : "";
    }
    root.innerHTML = `<h3>Matrix Signals</h3>${banner}
      <p class="note">Complete any of the 12 Season 1 tasks listed below. All three waves stay open for the entire season (the wave tabs are only for organization).</p>
      <p class="note">Most tasks require an action on X plus a proof link for the Referee. Account tasks (pin, bio, follow, like, repost) are verified directly on your X account, with no link needed.</p>
      <p class="note">The Referee manually approves or rejects every claim. Low-effort, copied, off-topic, or duplicated claims are rejected. Points are only awarded for claims approved while Season 1 is live (Dec 4–25, 2026).</p>
      ${refLine}
      <form class="s" id="sgJoin" autocomplete="off"><input id="sgHandle" maxlength="16" placeholder="@your_handle" aria-label="Your X handle"><button class="btn" type="submit">Join</button></form>
      <p class="note">No X login. Reviewers check that every signal you submit was posted from this handle.</p>
      <details class="note"><summary>Already joined on another device?</summary>
        <form class="s" id="sgKeyForm" autocomplete="off" style="margin-top:6px"><input id="sgKey" type="password" placeholder="Player key (onmxp_…)" aria-label="Player key"><button class="btn ghost" type="submit">Use key</button></form></details>
      <div class="note" id="sgMsg" aria-live="polite">${esc(note)}</div>`;
    root.querySelector("#sgJoin").onsubmit = async (ev) => {
      ev.preventDefault();
      const msg = root.querySelector("#sgMsg");
      const handle = root.querySelector("#sgHandle").value.trim();
      if (!/^@?[A-Za-z0-9_]{1,15}$/.test(handle)) { msg.textContent = ERR.invalid_handle; return; }
      msg.textContent = "Joining…";
      const r = await call("/v1/signals/register", { method: "POST", body: showReferral ? (refLink ? { handle, refToken: refLink.token } : { handle, ref: pendingRef || undefined }) : { handle } });
      if (!r.ok) { msg.textContent = errText(r.json, r.status); return; }
      player = { handle: r.json.handle, key: r.json.playerKey, refCode: r.json.refCode };
      store.set(PLAYER_KEY, player);
      store.del(REF_KEY, sessionStorage);
      store.del(REF_LINK_KEY);
      await renderPlayer({ justJoined: true });
    };
    root.querySelector("#sgKeyForm").onsubmit = async (ev) => {
      ev.preventDefault();
      const key = root.querySelector("#sgKey").value.trim();
      const r = await call("/v1/signals/me", { playerKey: key });
      if (!r.ok) { root.querySelector("#sgMsg").textContent = errText(r.json, r.status); return; }
      player = { handle: r.json.handle, key, refCode: r.json.refCode };
      store.set(PLAYER_KEY, player);
      await renderPlayer();
    };
  }

  async function renderPlayer({ justJoined = false } = {}) {
    const r = await call("/v1/signals/me", { playerKey: player.key });
    if (!r.ok) {
      if (r.status === 401) { store.del(PLAYER_KEY); player = null; return renderJoin("Saved player key no longer works — join again or use your key."); }
      root.innerHTML = `<h3>Matrix Signals</h3>${banner}<p class="note">${errText(r.json, r.status)}</p>`;
      return;
    }
    const me = r.json;
    const link = referralShareLink(SIGNALS.referralLinkBase, me.handle);
    const chip = (s) => s.status === "approved" ? `<span class="chip ok">Approved · +${s.credits} points</span>` : s.status === "rejected" ? `<span class="chip no">Not approved</span>` : `<span class="chip">In review</span>`;
    const list = me.signals.length ? me.signals.slice(0, 10).map((s) => `<li>${chip(s)} <b>${esc(TYPE_LABEL[s.type] || s.type)}</b> ${s.signalUrl ? ` · <a href="${esc(s.signalUrl)}" target="_blank" rel="noopener nofollow">post</a>` : ""}${s.status === "rejected" && rejectText(s) ? `<div class="note" data-reject-code="${esc(s.rejectCode || "")}">${esc(rejectText(s))}</div>` : ""}</li>`).join("") : `<li class="note">No signals yet.</li>`;
    const sigHtml = showSignals ? `
      <div class="sgstats"><div><div class="big" style="font-size:26px">${me.credits.seasonSignal}</div><div class="unit">Season ${me.season} signal points</div></div>
        ${showReferral ? `<div><div class="big" style="font-size:26px">${me.credits.referralLifetime}</div><div class="unit">Lifetime referral points</div></div>` : ""}</div>
      <form id="sgForm" class="sgform" autocomplete="off">
        <div class="full"><label for="sgType">Task</label><select id="sgType" required>${taskOptionsHtml()}</select></div>
        <div class="full task-hint" id="sgHint"></div>
        <div class="full" id="sgUrlRow"><label for="sgUrl" id="sgUrlLabel">Your post link</label><input id="sgUrl" type="url" inputmode="url" placeholder="https://x.com/${esc(me.handle.slice(1))}/status/…"></div>
        <div class="full" id="sgTargetRow"><label for="sgTarget" id="sgTargetLabel">Onchain Matrix post link</label><input id="sgTarget" type="url" inputmode="url" placeholder="https://x.com/…"></div>
        <div class="full note" id="sgVerifyNote" hidden></div>
        <div class="full sgrow"><label class="inl"><input id="sgMention" type="checkbox"> I mentioned @Onchain_Matrix</label><button class="btn" type="submit">Submit for review</button></div>
        <div class="full note" id="sgMsg" aria-live="polite"></div>
      </form>
      <p class="note">Up to ${SIGNALS.maxSubmissionsPerDay} claims per UTC day. Once tasks count one time per season; daily tasks reset every UTC day. Points are added only after the Referee approves your claim.</p>
      <h3 style="margin-top:10px">Your signals</h3><ul class="sglist">${list}</ul>` : "";
    const refHtml = showReferral ? `
      <div class="refbox"><div><b>Your referral link</b></div>
        <div class="rowline"><input readonly id="sgRefLink" value="${esc(link)}" aria-label="Your referral link"><button type="button" class="btn" id="sgRefCopy">Copy</button></div>
        <div class="note">Joined with your link: <b>${me.referrals.pending + me.referrals.qualified}</b> · With an approved signal: <b>${me.referrals.qualified}</b> · Referral points this season: <b>${fmtPts(me.referrals.seasonPoints || 0)}</b> of ${fmtPts(me.referrals.cap)} · Lifetime: <b>${fmtPts(me.referrals.l1Credits + me.referrals.l2Credits)}</b></div>
        <p class="note">${esc(referralPanelCopy(me.season))}</p>
        ${me.referredBy ? `<p class="note">You joined via ${esc(me.referredBy.handle)}.</p>` : ""}</div>` : "";
    const keyHtml = justJoined ? `<div class="refbox"><b>Your player key</b><div class="rowline"><input readonly id="sgKeyShow" value="${esc(player.key)}" aria-label="Your player key"><button type="button" class="btn ghost" id="sgKeyCopy">Copy</button></div>
      <p class="warnproto">Saved in this browser. Keep a copy to use another device — anyone with this key can submit as you. It is shown only once.</p></div>` : "";
    root.innerHTML = `<h3>Matrix Signals · ${esc(me.handle)}</h3>${banner}${keyHtml}${sigHtml}${refHtml}
      <p class="note"><button type="button" class="linkbtn" id="sgOut">Sign out of this browser</button></p>`;
    const copy = (btnId, inpId) => { const b = root.querySelector(btnId); if (b) b.onclick = async () => { const i = root.querySelector(inpId); try { await navigator.clipboard.writeText(i.value); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1200); } catch { i.select(); } }; };
    copy("#sgRefCopy", "#sgRefLink");
    copy("#sgKeyCopy", "#sgKeyShow");
    root.querySelector("#sgOut").onclick = () => { store.del(PLAYER_KEY); player = null; renderJoin(); };
    const form = root.querySelector("#sgForm");
    const syncTask = () => {
      const spec = taskFormSpec(form.querySelector("#sgType").value);
      if (!spec) return;
      const usage = (me.taskUsage || {})[spec.type] || { season: 0, today: 0 };
      form.querySelector("#sgHint").textContent = `${spec.points} points · ${spec.cap}${spec.stay ? " · must stay until season end" : ""} · used today: ${usage.today}, this season: ${usage.season}`;
      form.querySelector("#sgUrlRow").hidden = !spec.signal;
      if (spec.signal) { form.querySelector("#sgUrlLabel").textContent = spec.signal.label; form.querySelector("#sgUrl").placeholder = spec.signal.placeholder; }
      form.querySelector("#sgTargetRow").hidden = !spec.target;
      if (spec.target) { form.querySelector("#sgTargetLabel").textContent = spec.target.label; form.querySelector("#sgTarget").placeholder = spec.target.placeholder; }
      const vn = form.querySelector("#sgVerifyNote");
      vn.hidden = !spec.accountVerified; vn.textContent = spec.accountVerified ? spec.note : "";
    };
    if (form) { form.querySelector("#sgType").addEventListener("change", syncTask); syncTask(); }
    if (form) form.onsubmit = async (ev) => {
      ev.preventDefault();
      const msg = root.querySelector("#sgMsg");
      msg.textContent = "Submitting…";
      const body = {
        type: form.querySelector("#sgType").value,
        signalUrl: form.querySelector("#sgUrlRow").hidden ? "" : form.querySelector("#sgUrl").value.trim(),
        targetUrl: form.querySelector("#sgTargetRow").hidden ? "" : form.querySelector("#sgTarget").value.trim(),
        onmxMentioned: form.querySelector("#sgMention").checked,
      };
      const res = await call("/v1/signals", { method: "POST", body, playerKey: player.key });
      if (!res.ok) { msg.textContent = errText(res.json, res.status); return; }
      await renderPlayer();
      const m2 = root.querySelector("#sgMsg"); if (m2) m2.textContent = "Submitted — a reviewer will check it.";
    };
  }

  if (player && player.key) await renderPlayer(); else await renderJoin();
}

/** Season leaderboard from the Worker (approved signal points only). Returns the JSON body or throws. */
export async function fetchLeaderboard(apiBase, { adminPreview = null, limit = 20, handle = "" } = {}) {
  const q = new URLSearchParams({ limit: String(limit) });
  if (handle) q.set("handle", handle);
  const r = await api(apiBase, adminPreview)(`/v1/leaderboard?${q}`);
  if (!r.ok) throw new Error("leaderboard " + r.status);
  return r.json;
}
