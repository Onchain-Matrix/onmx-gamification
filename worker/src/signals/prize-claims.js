/**
 * Season 1 BNB prize payouts ($300 / $200 / $100) — ADMIN-ONLY scaffolding (owner handoff Dec 2 2026).
 * - Never transfers anything. There is no signing key and no RPC send in this Worker.
 * - A payout row is queued by an admin, must be explicitly approved by the owner (owner_approved = 1), and the owner sends
 *   the BNB manually from the hot wallet, then records the tx hash here.
 * - Approve / mark-paid are refused while PRODUCTION_GRANTS_ENABLED != "1".
 */
import { randomId } from "../lib/crypto.js";
import { validateWalletAddress } from "./wallet-collect.js";

export const PRIZE_SPLIT_USD = Object.freeze({ 1: 300, 2: 200, 3: 100 });
export const PRIZE_CURRENCY = "BNB";

const grantsOn = (env) => env.PRODUCTION_GRANTS_ENABLED === "1";
const grantsOffBody = () => ({ ok: false, error: "grants_disabled", note: "Prize approvals are off (PRODUCTION_GRANTS_ENABLED=0). Nothing was approved or sent." });

function publicPayout(r) {
  return {
    id: r.id, season: r.season, rank: r.rank, playerId: r.player_id, address: r.address, amountUsd: r.amount_usd, currency: r.currency,
    status: r.status, ownerApproved: !!r.owner_approved, approvedBy: r.approved_by, approvedAt: r.approved_at, txHash: r.tx_hash, createdAt: r.created_at,
  };
}

/** GET /v1/admin/prizes?season=N */
export async function adminPrizeList(env, url) {
  const s = Number(url.searchParams.get("season")) || Number(env.SEASON_NUMBER || 1);
  const rows = (await env.DB.prepare(`SELECT * FROM prize_payouts WHERE season = ? ORDER BY rank ASC`).bind(s).all()).results || [];
  return [200, { ok: true, season: s, grantsEnabled: grantsOn(env), autoTransfer: false, payouts: rows.map(publicPayout) }];
}

/** POST /v1/admin/prizes/queue  { season, rank (1-3), playerId, address } — creates a 'queued' row (owner_approved = 0). */
export async function adminPrizeQueue(env, body) {
  const season = Number(body?.season) || Number(env.SEASON_NUMBER || 1);
  const rank = Number(body?.rank);
  if (!PRIZE_SPLIT_USD[rank]) return [400, { ok: false, error: "invalid_rank" }];
  const playerId = String(body?.playerId || "");
  const player = playerId ? await env.DB.prepare(`SELECT id FROM signal_players WHERE id = ?`).bind(playerId).first() : null;
  if (!player) return [404, { ok: false, error: "player_not_found" }];
  const v = validateWalletAddress(body?.address);
  if (!v.ok) return [400, { ok: false, error: v.error }];
  const now = new Date().toISOString();
  const id = randomId(16);
  try {
    await env.DB.prepare(
      `INSERT INTO prize_payouts (id, season, rank, player_id, address, amount_usd, currency, status, owner_approved, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)`
    ).bind(id, season, rank, playerId, v.checksumAddress, PRIZE_SPLIT_USD[rank], PRIZE_CURRENCY, now).run();
  } catch (e) {
    if (/UNIQUE/i.test(String(e && e.message))) return [409, { ok: false, error: "rank_already_queued" }];
    throw e;
  }
  const row = await env.DB.prepare(`SELECT * FROM prize_payouts WHERE id = ?`).bind(id).first();
  return [200, { ok: true, payout: publicPayout(row), note: "Queued only. Owner approval is required, and the BNB is sent manually." }];
}

/** POST /v1/admin/prizes/:id/approve  { approvedBy, confirm: "APPROVE" } — owner approval; never sends funds. */
export async function adminPrizeApprove(env, id, body) {
  if (!grantsOn(env)) return [403, grantsOffBody()];
  if (String(body?.confirm || "") !== "APPROVE") return [400, { ok: false, error: "confirm_required", note: 'Send confirm: "APPROVE".' }];
  const by = String(body?.approvedBy || "").trim().slice(0, 80);
  if (by.length < 2) return [400, { ok: false, error: "approved_by_required" }];
  const now = new Date().toISOString();
  const upd = await env.DB.prepare(
    `UPDATE prize_payouts SET owner_approved = 1, approved_by = ?, approved_at = ?, status = 'approved_manual_send' WHERE id = ? AND status = 'queued' AND owner_approved = 0`
  ).bind(by, now, id).run();
  if (!upd.meta?.changes) return [409, { ok: false, error: "not_queued" }];
  return [200, { ok: true, id, status: "approved_manual_send", autoTransfer: false, note: "Approved. Send the BNB manually from the hot wallet, then record the tx hash." }];
}

/** POST /v1/admin/prizes/:id/mark-paid  { txHash } — records a manual transfer. Requires owner_approved = 1. */
export async function adminPrizeMarkPaid(env, id, body) {
  if (!grantsOn(env)) return [403, grantsOffBody()];
  const tx = String(body?.txHash || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(tx)) return [400, { ok: false, error: "invalid_tx_hash" }];
  const upd = await env.DB.prepare(
    `UPDATE prize_payouts SET tx_hash = ?, status = 'paid' WHERE id = ? AND owner_approved = 1 AND status = 'approved_manual_send'`
  ).bind(tx.toLowerCase(), id).run();
  if (!upd.meta?.changes) return [409, { ok: false, error: "not_owner_approved" }];
  return [200, { ok: true, id, status: "paid" }];
}
