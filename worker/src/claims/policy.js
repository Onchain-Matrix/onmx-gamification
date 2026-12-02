/**
 * Server-authoritative season / treasury-buy policy (PROVISIONAL).
 * points-tasks-v1 (owner approved Dec 1 2026): treasury deposit points = 5 × √USD, capped at 250 per player per season (sqrt-v1,
 * replacing exp-v1). Formula constants come from the shared src/points-tasks.js. Worker is source of truth for claims.
 */
import { POINTS_TASKS_POLICY, depositPoints } from "../../../src/points-tasks.js";

export const POLICY = Object.freeze({
  version: "claims-policy-v1",
  formulaVersion: POINTS_TASKS_POLICY.deposit.formulaVersion, // "sqrt-v1" (was "exp-v1")
  capPoints: POINTS_TASKS_POLICY.deposit.capPointsPerSeason,  // 250
  coefficient: POINTS_TASKS_POLICY.deposit.coefficient,      // 5
  seasonNumber: 1,
  // Owner-approved Season 1 schedule (handoff t95u, Dec 2 2026): Fri Dec 4 12:00 PM ET → Fri Dec 25 12:00 PM ET
  // (2026-12-04T17:00:00Z → 2026-12-25T17:00:00Z; was Wed Dec 2 → Wed Dec 23). Matches src/config.js SEASON.
  seasonStart: "2026-12-04T12:00:00-05:00",
  seasonEnd: "2026-12-25T12:00:00-05:00",
  lifetimeStart: "2026-12-04T12:00:00-05:00",
  // Pre-launch purchases stay UNASSIGNED until owner instruction — never silently backdated.
  prelaunchAssignment: "unassigned",
  nextSeasonNumber: 2, // explicit queue target for same-season subsequent purchases
  contracts: Object.freeze({
    bnbChainId: 56,
    ethChainId: 1,
    seedSaleBnb: "0x933c05b86dbd2234a23810f5d447b4537a907b08",
    seedSaleEth: "0x08c701207be45e8884fa48572a0517efba796cc0",
    // Magna vesting is NOT the sale
    magnaSeedVestingBnb: "0x7658e0a72ef50b319e99841f2b501c8013019b1d",
    usdtDecimalsBnb: 18,
    usdtDecimalsEth: 6,
  }),
  receiptVerification: "decoder_implemented_grants_off",
});

export function toInstantMs(iso) {
  const s = String(iso ?? "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + "T12:00:00-05:00");
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new Error("bad date: " + iso);
  return t;
}

/** points = min(cap, round(coefficient × √usd, 2)) — 5 × √USD capped at 250. Non-finite / ≤ 0 ⇒ 0. */
export function treasuryBuyPoints(usd, policy = POLICY) {
  const cap = Number(policy.capPoints) || 0;
  const coefficient = Number(policy.coefficient) || 0;
  if (!(cap > 0) || !(coefficient > 0)) return 0;
  return depositPoints(usd, { deposit: { coefficient, capPointsPerSeason: cap } });
}

export function classifyPurchaseTime(purchaseMs, policy = POLICY) {
  const life = toInstantMs(policy.lifetimeStart);
  const start = toInstantMs(policy.seasonStart);
  const end = toInstantMs(policy.seasonEnd);
  if (purchaseMs < life || purchaseMs < start) {
    return {
      purchaseSeason: null,
      awardSeason: null,
      queueReason: "unassigned_prelaunch",
      status: "unassigned",
    };
  }
  if (purchaseMs >= start && purchaseMs < end) {
    return {
      purchaseSeason: policy.seasonNumber,
      awardSeason: policy.seasonNumber, // may be overridden to next if claim already exists
      queueReason: "first_in_season",
      status: "in_season",
    };
  }
  // After season end — not silently awarded; explicit future queue only via policy lock
  return {
    purchaseSeason: null,
    awardSeason: null,
    queueReason: "outside_season_unassigned",
    status: "unassigned",
  };
}

/**
 * Decide award season given existing in-season claims for this identity.
 * First eligible in-season → current season. Later same-season → next season queue (locked).
 * Does NOT increase current-season claim points.
 */
export function resolveAwardSeason({ classification, existingCurrentSeasonClaims }, policy = POLICY) {
  if (classification.status === "unassigned") {
    return {
      purchaseSeason: null,
      awardSeason: null,
      queueReason: classification.queueReason,
      pointsApply: false,
    };
  }
  if ((existingCurrentSeasonClaims || 0) === 0) {
    return {
      purchaseSeason: classification.purchaseSeason,
      awardSeason: classification.awardSeason,
      queueReason: "first_in_season",
      pointsApply: true,
    };
  }
  return {
    purchaseSeason: classification.purchaseSeason,
    awardSeason: policy.nextSeasonNumber,
    queueReason: "next_season_queue",
    pointsApply: true, // snapshot points stored; awarded to next season only
  };
}

export function publicConfig(env) {
  const xConfigured = Boolean(env.X_CLIENT_ID && env.X_CLIENT_SECRET && env.X_REDIRECT_URI);
  const sessionConfigured = Boolean(env.SESSION_SECRET && String(env.SESSION_SECRET).length >= 32);
  const rpcConfigured = Boolean(env.BNB_RPC_URL || env.ETH_RPC_URL);
  return {
    service: "onmx-gamification-claims",
    provisional: true,
    policyVersion: POLICY.version,
    formulaVersion: POLICY.formulaVersion,
    formula: "points=min(250, round(5*sqrt(USD),2))",
    capPointsPerPlayerSeason: POLICY.capPoints,
    season: {
      number: POLICY.seasonNumber,
      start: POLICY.seasonStart,
      end: POLICY.seasonEnd,
      lifetimeStart: POLICY.lifetimeStart,
      nextSeasonNumber: POLICY.nextSeasonNumber,
    },
    prelaunchPurchases: "unassigned_until_owner_instruction",
    readiness: {
      sessionSecrets: sessionConfigured,
      xOAuth: xConfigured,
      // Code implements full PKCE; UI login only when secrets present. Still no production grants.
      xLoginEnabled: xConfigured,
      xLoginUiSafe: xConfigured, // parent still must supply product app secrets
      sessionModes: ["bearer", "cookie"],
      preferredCrossSiteSession: "bearer",
      // Human/derived; nested `receipts` on /v1/config carries full decoder status.
      receiptVerification: "decoder_implemented_grants_off",
      rpc: rpcConfigured,
      productionGrantsEnabled: false,
      walletCollectionEnabled: env.WALLET_COLLECTION_ENABLED === "1",
      ordinaryPlayRequiresWallet: false,
      eip1271: rpcConfigured ? "optional_eth_call" : "unsupported_without_rpc",
    },
    blockers: [
      !sessionConfigured && "SESSION_SECRET missing or too short",
      !xConfigured && "X OAuth app secrets not configured (X_CLIENT_ID / X_CLIENT_SECRET / X_REDIRECT_URI)",
      "Seed sale decoder implemented (ETH+BNB mined cross-checked); production grants OFF until X OAuth secrets + owner prelaunch policy",
      !rpcConfigured && "BNB_RPC_URL / ETH_RPC_URL unset — public RPC defaults used for receipts; EIP-1271 optional eth_call needs reachable RPC",
    ].filter(Boolean),
    contracts: POLICY.contracts,
    corsOrigin: env.ALLOWED_ORIGIN || "https://onchain-matrix.github.io",
  };
}
