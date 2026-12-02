/**
 * Season 1 wallet collection (owner handoff Dec 2 2026). GATED OFF until post-launch: WALLET_COLLECTION_ENABLED must be "1".
 * - Collected after the player's FIRST ACCEPTED ACTION (>= 1 approved signal), never at join.
 * - WalletConnect preferred; plain address fallback with an EIP-55 checksum check.
 * - Storing an address never moves funds. Prize payouts are a separate, owner-approved flow (prize-claims.js).
 */
import { keccak_256 } from "../auth/keccak.js";
import { randomId } from "../lib/crypto.js";
import { rateLimit } from "../lib/rate.js";
import { gateOpen, loadPlayerByKey } from "./handlers.js";

const HEX40 = /^0x[0-9a-fA-F]{40}$/;
const enc = new TextEncoder();

/** EIP-55 mixed-case checksum encoding of a 0x address (input any case). Returns null for a malformed address. */
export function toChecksumAddress(address) {
  const a = String(address ?? "").trim();
  if (!HEX40.test(a)) return null;
  const lower = a.slice(2).toLowerCase();
  const hash = keccak_256(enc.encode(lower));
  let out = "0x";
  for (let i = 0; i < 40; i++) {
    const nibble = (hash[i >> 1] >> (i % 2 === 0 ? 4 : 0)) & 0x0f;
    const c = lower[i];
    out += nibble >= 8 ? c.toUpperCase() : c;
  }
  return out;
}

/**
 * Validate an address for collection.
 * - Malformed ⇒ invalid_address. Zero address ⇒ invalid_address.
 * - Mixed case ⇒ must match EIP-55 exactly (typo guard) else bad_checksum.
 * - All-lowercase / all-uppercase (no checksum information) ⇒ accepted and stored with its checksum form.
 */
export function validateWalletAddress(address) {
  const a = String(address ?? "").trim();
  if (!HEX40.test(a)) return { ok: false, error: "invalid_address" };
  const body = a.slice(2);
  if (/^0+$/.test(body)) return { ok: false, error: "invalid_address" };
  const checksum = toChecksumAddress(a);
  const hasLower = /[a-f]/.test(body), hasUpper = /[A-F]/.test(body);
  if (hasLower && hasUpper && a !== checksum) return { ok: false, error: "bad_checksum" };
  return { ok: true, address: a, checksumAddress: checksum, lower: "0x" + body.toLowerCase(), checksumVerified: hasLower && hasUpper };
}

export function walletCollectionEnabled(env) {
  return env.WALLET_COLLECTION_ENABLED === "1";
}

const disabledBody = () => ({ ok: false, error: "wallet_collection_disabled", note: "Wallet collection opens after launch. No wallet is needed to play Season 1." });

async function approvedCount(env, playerId) {
  return Number((await env.DB.prepare(`SELECT COUNT(*) AS n FROM signals WHERE player_id = ? AND status = 'approved'`).bind(playerId).first())?.n) || 0;
}

function publicWallet(r) {
  return r ? { address: r.checksum_address, method: r.method, status: r.status, submittedAt: r.created_at, updatedAt: r.updated_at } : null;
}

/** POST /v1/wallet/submit  { address, method: "walletconnect" | "manual" }  (X-Player-Key) */
export async function handleWalletSubmit(env, request, body) {
  if (!walletCollectionEnabled(env)) return [403, disabledBody()];
  const gate = await gateOpen(env, request);
  if (!gate.ok) return [gate.status, { ok: false, error: gate.error }];
  const p = await loadPlayerByKey(env, request);
  if (!p) return [401, { ok: false, error: "player_unauthorized" }];
  const rl = await rateLimit(env.DB, `wallet:${p.id}`, 10, 3_600_000);
  if (!rl.ok) return [429, { ok: false, error: "rate_limited" }];
  if ((await approvedCount(env, p.id)) < 1) {
    return [403, { ok: false, error: "first_action_required", note: "Add your wallet after your first approved claim." }];
  }
  const method = String(body?.method || "manual").toLowerCase();
  if (!["walletconnect", "manual"].includes(method)) return [400, { ok: false, error: "invalid_method" }];
  const v = validateWalletAddress(body?.address);
  if (!v.ok) return [400, { ok: false, error: v.error }];
  const other = await env.DB.prepare(
    `SELECT 1 FROM wallet_submissions WHERE lower(checksum_address) = ? AND player_id != ? AND status = 'active' LIMIT 1`
  ).bind(v.lower, p.id).first();
  if (other) return [409, { ok: false, error: "address_in_use", note: "This address is already linked to another player." }];
  const now = new Date().toISOString();
  const id = randomId(16);
  await env.DB.batch([
    env.DB.prepare(`UPDATE wallet_submissions SET status = 'replaced', updated_at = ? WHERE player_id = ? AND status = 'active'`).bind(now, p.id),
    env.DB.prepare(
      `INSERT INTO wallet_submissions (id, player_id, address, checksum_address, method, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)`
    ).bind(id, p.id, v.address, v.checksumAddress, method, now, now),
  ]);
  const row = await env.DB.prepare(`SELECT * FROM wallet_submissions WHERE id = ?`).bind(id).first();
  return [200, { ok: true, wallet: publicWallet(row), checksumVerified: v.checksumVerified }];
}

/** GET /v1/wallet/me (X-Player-Key). Returns the enabled flag; the saved wallet only when collection is on. */
export async function handleWalletMe(env, request) {
  if (!walletCollectionEnabled(env)) return [200, { ok: true, enabled: false, wallet: null, note: disabledBody().note }];
  const gate = await gateOpen(env, request);
  if (!gate.ok) return [gate.status, { ok: false, error: gate.error }];
  const p = await loadPlayerByKey(env, request);
  if (!p) return [401, { ok: false, error: "player_unauthorized" }];
  const row = await env.DB.prepare(`SELECT * FROM wallet_submissions WHERE player_id = ? AND status = 'active' ORDER BY created_at DESC LIMIT 1`).bind(p.id).first();
  return [200, { ok: true, enabled: true, eligible: (await approvedCount(env, p.id)) >= 1, wallet: publicWallet(row) }];
}
