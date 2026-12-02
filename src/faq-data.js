/**
 * Season 1 support FAQ (draft for owner review). Static fallback for GET /v1/faq and the page FAQ search.
 * Mirrors the seed rows in worker/migrations/0006_season1_support.sql (faq_entries).
 * Copy rules (FACTS.md): no token conversion rate, no TGE date, no timelock claims.
 */
export const FAQ_ENTRIES = Object.freeze([
  { id: "dates", category: "Season", sort: 10, keywords: "dates start end when time season window",
    question: "When does Season 1 run?",
    answer: "Season 1 starts Friday, Dec 4 at 12:00 PM ET and ends Friday, Dec 25 at 12:00 PM ET. Points count only for claims approved during the season." },
  { id: "waves", category: "Tasks", sort: 20, keywords: "waves wave 1 2 3 locked open tabs unlock",
    question: "Do I have to finish Wave 1 before Wave 2?",
    answer: "No. All three waves are open for the whole season. The wave tabs only group the tasks to make them easier to find." },
  { id: "caps", category: "Tasks", sort: 30, keywords: "limit cap daily once per day reset utc",
    question: "How often can I claim each task?",
    answer: "Once tasks count one time per season. Daily tasks reset every UTC day (7:00 PM ET). Replies to non-OM posts count twice a day, on two different accounts." },
  { id: "pinned", category: "Tasks", sort: 40, keywords: "pin pinned bio unpin remove season end",
    question: "What if I unpin the post or remove $ONMX from my bio?",
    answer: "The pinned post and the $ONMX bio tag must stay until the season ends. The Referee can re-check, and removed items can lose their points." },
  { id: "review", category: "Review", sort: 50, keywords: "referee review approved pending how long",
    question: "Who approves my claims?",
    answer: "The Referee reviews every claim. Points are added only after a claim is approved. Pending claims show as In review." },
  { id: "rejected", category: "Review", sort: 60, keywords: "rejected reject reason not approved why",
    question: "Why was my claim rejected?",
    answer: "Every rejected claim shows a reason, for example greeting-only, emoji-only, copied line, engagement bait, coordinated duplicate, off-topic or unverified, or task cap reached. Fix the issue and submit a new post." },
  { id: "points_credits", category: "Points", sort: 70, keywords: "points credits convert conversion 100 championship tokens referral multiplier",
    question: "What is the difference between points and Credits?",
    answer: "Points rank you in the current season. At the end of each season, your season points convert to Credits at 100 points = 1 Credit. Lifetime referral points do not add to season points. They apply a provisional bonus multiplier to those Credits (see How do referrals work?). Credits accumulate across seasons for the championship. Any later swap of Credits for tokens is provisional and not guaranteed." },
  { id: "prize", category: "Prize", sort: 80, keywords: "prize bnb top 3 300 200 100 payout paid",
    question: "What is the Season 1 prize?",
    answer: "$600 paid in BNB to the top 3 by season points: $300 for 1st, $200 for 2nd and $100 for 3rd. Every payout is approved manually by the owner before it is sent." },
  { id: "referral", category: "Referrals", sort: 90, keywords: "referral invite friend 5% 2.5% cap link multiplier credits bonus provisional",
    question: "How do referrals work?",
    answer: "You earn 5% of the points your invited friends earn from approved claims, and 2.5% of the points earned by players they invite. Referral points are capped at 250,000 per account per season. Referral points do not add to Season 1 points and do not affect Season 1 ranking or the $600 BNB prize. Instead, lifetime referral points apply a provisional bonus multiplier to the Credits you earn from season tasks: 1 + (referral points / 10,000), capped at 2x. The exact formula will be finalized before Credits are settled." },
  { id: "wallet", category: "Wallet", sort: 100, keywords: "wallet address walletconnect connect payout bnb",
    question: "When do I add my wallet?",
    answer: "Not at join. Wallet collection opens after launch, and only for players with at least one approved claim. WalletConnect is preferred, with a plain address (checksum checked) as a fallback." },
  { id: "fake", category: "Review", sort: 110, keywords: "fake accounts bots bought coordinated sybil multiple",
    question: "Can I use more than one account?",
    answer: "No. The Referee checks for fake, bought or coordinated accounts. Flagged claims are rejected and repeat offenders lose their points." },
]);

const norm = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9$%. ]+/g, " ");

/** Simple keyword search: every query word must appear in question, answer, keywords or category. Ranked by question hits. */
export function searchFaq(query, entries = FAQ_ENTRIES) {
  const words = norm(query).split(/\s+/).filter((w) => w.length > 0).slice(0, 8);
  const sorted = [...entries].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  if (!words.length) return sorted;
  const scored = [];
  for (const e of sorted) {
    const q = norm(e.question), hay = norm([e.question, e.answer, e.keywords, e.category].join(" "));
    if (!words.every((w) => hay.includes(w))) continue;
    const score = words.reduce((s, w) => s + (q.includes(w) ? 2 : 0) + (norm(e.keywords).includes(w) ? 1 : 0), 0);
    scored.push({ e, score });
  }
  return scored.sort((a, b) => b.score - a.score || (a.e.sort ?? 0) - (b.e.sort ?? 0)).map((x) => x.e);
}
