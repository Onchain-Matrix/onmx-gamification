/**
 * GET /v1/faq?q=... — read-only Season 1 support FAQ search over faq_entries (0006_season1_support.sql),
 * with a static fallback from src/faq-data.js when the table is missing or empty.
 */
import { FAQ_ENTRIES, searchFaq } from "../../../src/faq-data.js";

function fromRow(r) {
  return { id: String(r.id), category: r.category, question: r.question, answer: r.answer, keywords: r.keywords || "", sort: Number(r.sort_order) || 0 };
}

export async function handleFaq(env, url) {
  const q = String(url.searchParams.get("q") || "").slice(0, 120);
  let entries = null;
  let source = "d1";
  try {
    const rows = (await env.DB.prepare(`SELECT id, category, question, answer, keywords, sort_order FROM faq_entries WHERE active = 1 ORDER BY sort_order ASC`).all()).results || [];
    entries = rows.length ? rows.map(fromRow) : null;
  } catch {
    entries = null;
  }
  if (!entries) { entries = FAQ_ENTRIES; source = "static"; }
  const hits = searchFaq(q, entries).slice(0, 20).map(({ id, category, question, answer }) => ({ id, category, question, answer }));
  return [200, { ok: true, q, source, count: hits.length, results: hits }];
}
