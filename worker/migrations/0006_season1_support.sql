-- season1-handoff-v1 (owner approved handoff Dec 2 2026). Season 1 support tables. Idempotent (IF NOT EXISTS / INSERT OR IGNORE).
-- NOT applied to production until the owner says yes. No existing table or row is changed.
-- Wallet collection stays OFF (WALLET_COLLECTION_ENABLED=0) and prize payouts need owner approval (PRODUCTION_GRANTS_ENABLED=0).
-- Nothing in this migration moves funds.

-- Wallet addresses collected after a player's first approved claim (post-launch). One active row per player.
CREATE TABLE IF NOT EXISTS wallet_submissions (
  id TEXT PRIMARY KEY NOT NULL,
  player_id TEXT NOT NULL REFERENCES signal_players(id),
  address TEXT NOT NULL,                 -- as submitted
  checksum_address TEXT NOT NULL,        -- EIP-55 form
  method TEXT NOT NULL,                  -- walletconnect | manual
  status TEXT NOT NULL DEFAULT 'active', -- active | replaced | revoked
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wallet_player ON wallet_submissions(player_id, status);
CREATE INDEX IF NOT EXISTS idx_wallet_checksum ON wallet_submissions(checksum_address);

-- Season prize payouts (BNB, $300 / $200 / $100). Queued by an admin, approved by the owner, sent MANUALLY. Never automatic.
CREATE TABLE IF NOT EXISTS prize_payouts (
  id TEXT PRIMARY KEY NOT NULL,
  season INTEGER NOT NULL,
  rank INTEGER NOT NULL,
  player_id TEXT NOT NULL REFERENCES signal_players(id),
  address TEXT NOT NULL,
  amount_usd REAL NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BNB',
  status TEXT NOT NULL DEFAULT 'queued',  -- queued | approved_manual_send | paid | cancelled
  owner_approved INTEGER NOT NULL DEFAULT 0,
  approved_by TEXT,
  approved_at TEXT,
  tx_hash TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (season, rank)
);

-- Support FAQ bank (read-only search at GET /v1/faq).
CREATE TABLE IF NOT EXISTS faq_entries (
  id TEXT PRIMARY KEY NOT NULL,
  category TEXT NOT NULL,
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  keywords TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Standardized reject reasons. signals.reject_reason stores one of these codes. Players see player_message.
CREATE TABLE IF NOT EXISTS reject_reason_codes (
  code TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  player_message TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

-- Supports the Season 1 per-task caps (once per season, N per UTC day) in handleSubmit / adminApprove.
CREATE INDEX IF NOT EXISTS idx_signals_player_season_type_day ON signals(player_id, season, signal_type, submitted_day, status);

INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('greeting_only', 'Greeting-only reply (e.g. "GM", "hello")', 'Not approved: greeting-only replies like "GM" or "hello" don''t count. Add something useful to the conversation.', 10, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('emoji_only', 'Emoji-only or reaction-only reply', 'Not approved: emoji-only or reaction-only replies don''t count. Write a reply in your own words.', 20, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('copied_line', 'Copy-pasted or template line', 'Not approved: this looks copy-pasted or templated. Rewrite it in your own words.', 30, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('engagement_bait', 'Bait question with no real substance', 'Not approved: engagement bait with no real substance doesn''t count. Share a real point or question.', 40, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('coordinated_duplicate', 'Identical or near-identical text across accounts', 'Not approved: the same or nearly the same text was posted from several accounts. Coordinated posting isn''t allowed.', 50, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('off_topic_or_unverified', 'Off-topic, missing proof, or unverifiable action', 'Not approved: the post is off-topic or the Referee couldn''t verify the action from the link you sent. Check the link and try again.', 60, 1);
INSERT OR IGNORE INTO reject_reason_codes (code, label, player_message, sort_order, active) VALUES ('cap_or_duplicate', 'Task cap reached or duplicate link already submitted', 'Not approved: you already reached the limit for this task, or this link was already submitted.', 70, 1);

INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('dates', 'Season', 'When does Season 1 run?', 'Season 1 starts Friday, Dec 4 at 12:00 PM ET and ends Friday, Dec 25 at 12:00 PM ET. Points count only for claims approved during the season.', 'dates start end when time season window', 10, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('waves', 'Tasks', 'Do I have to finish Wave 1 before Wave 2?', 'No. All three waves are open for the whole season. The wave tabs only group the tasks to make them easier to find.', 'waves wave 1 2 3 locked open tabs unlock', 20, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('caps', 'Tasks', 'How often can I claim each task?', 'Once tasks count one time per season. Daily tasks reset every UTC day (7:00 PM ET). Replies to non-OM posts count twice a day, on two different accounts.', 'limit cap daily once per day reset utc', 30, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('pinned', 'Tasks', 'What if I unpin the post or remove $ONMX from my bio?', 'The pinned post and the $ONMX bio tag must stay until the season ends. The Referee can re-check, and removed items can lose their points.', 'pin pinned bio unpin remove season end', 40, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('review', 'Review', 'Who approves my claims?', 'The Referee reviews every claim. Points are added only after a claim is approved. Pending claims show as In review.', 'referee review approved pending how long', 50, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('rejected', 'Review', 'Why was my claim rejected?', 'Every rejected claim shows a reason, for example greeting-only, emoji-only, copied line, engagement bait, coordinated duplicate, off-topic or unverified, or task cap reached. Fix the issue and submit a new post.', 'rejected reject reason not approved why', 60, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('points_credits', 'Points', 'What is the difference between points and Credits?', 'Points rank you in the current season. At the end of each season, your season points convert to Credits at 100 points = 1 Credit. Lifetime referral points do not add to season points. They apply a provisional bonus multiplier to those Credits (see How do referrals work?). Credits accumulate across seasons for the championship. Any later swap of Credits for tokens is provisional and not guaranteed.', 'points credits convert conversion 100 championship tokens referral multiplier', 70, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('prize', 'Prize', 'What is the Season 1 prize?', '$600 paid in BNB to the top 3 by season points: $300 for 1st, $200 for 2nd and $100 for 3rd. Every payout is approved manually by the owner before it is sent.', 'prize bnb top 3 300 200 100 payout paid', 80, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('referral', 'Referrals', 'How do referrals work?', 'You earn 5% of the points your invited friends earn from approved claims, and 2.5% of the points earned by players they invite. Referral points are capped at 250,000 per account per season. Referral points do not add to Season 1 points and do not affect Season 1 ranking or the $600 BNB prize. Instead, lifetime referral points apply a provisional bonus multiplier to the Credits you earn from season tasks: 1 + (referral points / 10,000), capped at 2x. The exact formula will be finalized before Credits are settled.', 'referral invite friend 5% 2.5% cap link multiplier credits bonus provisional', 90, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('wallet', 'Wallet', 'When do I add my wallet?', 'Not at join. Wallet collection opens after launch, and only for players with at least one approved claim. WalletConnect is preferred, with a plain address (checksum checked) as a fallback.', 'wallet address walletconnect connect payout bnb', 100, 1);
INSERT OR IGNORE INTO faq_entries (id, category, question, answer, keywords, sort_order, active) VALUES ('fake', 'Review', 'Can I use more than one account?', 'No. The Referee checks for fake, bought or coordinated accounts. Flagged claims are rejected and repeat offenders lose their points.', 'fake accounts bots bought coordinated sybil multiple', 110, 1);
