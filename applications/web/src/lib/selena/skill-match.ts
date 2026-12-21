// ═══════════════════════════════════════════════════════════════════
// skill-match.ts — مطابقة حتمية من جهة العميل (P2 — اكتشاف المهارات).
//
// Deterministic client-side skill/capability matching: zero LLM tokens,
// zero dependencies, no network. A faithful port of the Hermes server
// matcher (`agent/prompt_builder.py::_scoped_skill_matches`): the same
// normalisation, the same Arabic->English synonym map (ar-data.ts,
// generated from the server source), the same Egyptian-Arabic stemmer
// (prefix+suffix BFS), the same BM25-lite weights (name x3, category /
// description / tags x1), the same Arabic-token arm (+2.0 per Arabic
// query word whose base forms hit the doc's Arabic tokens) and the
// same full-name bonus. Client and server rank the same query the same
// way — by construction, not by luck.
//
// ADDITIVE, never a gate: it only RANKS. A query with no match returns []
// and the caller shows the full list (or its honest empty state) —
// matching never hides a skill, and never answers "no such skill" on
// its own. The enforced fallback before any "no such skill" reply lives
// in hermes-gap-recovery.ts (chat mode, registry search); this module is
// the ranking it (and the Discover/Skills pages) run.
// ═══════════════════════════════════════════════════════════════════

import { AR_SYN, AR_PHRASES, SCOPED_QUERY_STOPWORDS } from "./ar-data";

const AR_DIACRITICS = /[\u064b-\u0652\u0670\u0640]/g;
const ALEF_MAP: Record<string, string> = { "أ": "ا", "إ": "ا", "آ": "ا", "ة": "ه", "ى": "ي" };
const AR_PREFIXES = ["وال", "بال", "فال", "لل", "ال", "ب", "ف", "و", "ل"];
// Egyptian-Arabic possessive/object suffixes, longest first — same list
// as the server (_AR_SUFFIXES).
const AR_SUFFIXES = [
  "هولي", "هولك", "هولها", "هوله", "هولنا", "هولهم",
  "لي", "لك", "لها", "له", "لنا", "لكم", "لهم", "لهن",
  "ني", "نا", "كم", "هم", "هن", "كن", "ها", "ه", "ك", "ي",
  "ات", "ين", "ون", "ان", "تي", "تو",
];

/** Normalise Arabic + Latin text exactly like the server matcher. */
export function normalizeAr(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(AR_DIACRITICS, "")
    .split("")
    .map((ch) => ALEF_MAP[ch] ?? ch)
    .join("");
}

function stripArPrefix(tok: string): string {
  for (const p of AR_PREFIXES) {
    if (tok.length > p.length + 2 && tok.startsWith(p)) return tok.slice(p.length);
  }
  return tok;
}

/** All stems from stripping ONE Egyptian suffix (longest first). */
function arSuffixStems(tok: string): string[] {
  const out: string[] = [];
  for (const s of AR_SUFFIXES) {
    if (tok.endsWith(s) && tok.length > s.length + 1) {
      const rest = tok.slice(0, -s.length);
      if (rest.length >= 2 && !out.includes(rest)) out.push(rest);
    }
  }
  return out;
}

/**
 * All candidate base forms for one Arabic token (BFS over stems),
 * capped at 12 — a direct port of `_ar_token_candidates`.
 */
export function arTokenCandidates(tok: string): string[] {
  const cands: string[] = [];
  const seen = new Set<string>();
  const queue: string[] = [tok];
  while (queue.length > 0 && cands.length < 12) {
    const cur = queue.shift()!;
    if (seen.has(cur)) continue;
    seen.add(cur);
    if (cur.length >= 2) cands.push(cur);
    const p = stripArPrefix(cur);
    if (p !== cur && !seen.has(p)) queue.push(p);
    for (const st of arSuffixStems(cur)) {
      if (!seen.has(st)) queue.push(st);
    }
  }
  return cands;
}

function normLatinToken(tok: string): string {
  // Same light plural normalisation as the server: one trailing "s" off
  // tokens longer than 3 chars ("scripts" -> "script", "files" -> "file").
  if (tok.length > 3 && tok.endsWith("s") && !tok.endsWith("ss")) return tok.slice(0, -1);
  return tok;
}

/** Raw query/document tokens: Latin runs + Arabic runs (raw + prefix-stripped). */
export function tokenize(text: string): string[] {
  const norm = normalizeAr(text);
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (t: string) => {
    if (t.length >= 2 && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  };
  for (const m of norm.matchAll(/[a-z0-9]+/g)) push(normLatinToken(m[0]));
  for (const m of norm.matchAll(/[\u0600-\u06ff]+/g)) {
    push(m[0]);
    push(stripArPrefix(m[0]));
  }
  return out;
}

/**
 * Deterministic query tokens — a direct port of `_scoped_query_tokens`:
 * Latin tokens first (stopwords out), then Arabic tokens expanded to
 * English task keywords through the synonym map (every candidate base
 * form is tried), then multi-word Arabic phrases.
 */
export function scopedQueryTokens(text: string): string[] {
  if (!text) return [];
  const norm = normalizeAr(text);
  const out: string[] = [];
  const push = (tok: string) => {
    if (tok.length >= 2 && !out.includes(tok)) {
      out.push(tok);
      return out.length >= 200;
    }
    return false;
  };
  for (const m of norm.matchAll(/[a-z0-9]+/g)) {
    // Same order as the server: stopword check on the RAW token, then
    // plural normalisation — "this" is a stopword, "thi" is not, so
    // checking after normalising would leak a dead token into the query.
    const raw = m[0];
    if (raw.length < 2 || SCOPED_QUERY_STOPWORDS.has(raw)) continue;
    if (push(normLatinToken(raw))) return out;
  }
  for (const m of norm.matchAll(/[\u0600-\u06ff]+/g)) {
    for (const cand of arTokenCandidates(m[0])) {
      for (const syn of AR_SYN[cand] ?? []) {
        for (const piece of syn.matchAll(/[a-z0-9]+/g)) {
          if (push(normLatinToken(piece[0]))) return out;
        }
      }
    }
  }
  for (const [phrase, kws] of Object.entries(AR_PHRASES)) {
    if (norm.includes(phrase)) {
      for (const kw of kws) {
        for (const piece of kw.matchAll(/[a-z0-9]+/g)) {
          if (push(normLatinToken(piece[0]))) return out;
        }
      }
    }
  }
  return out;
}

export interface MatchableItem {
  name: string;
  description?: string;
  category?: string;
  tags?: string[];
}

export interface RankedMatch<T> {
  item: T;
  score: number;
  /** True when the item matched by exact name (full name in the query). */
  exact: boolean;
}

/**
 * Rank items for a query — a direct port of `_scoped_skill_matches`
 * (BM25-lite IDF over the corpus, name x3, category/description/tags x1,
 * Arabic-token arm +2.0, full-name bonus +2.0, exact-name bypass).
 * Returns matches in rank order (score > 0 only); [] when nothing scores.
 * Ties break by corpus order (stable sort) — deterministic per process.
 */
export function matchItems<T extends MatchableItem>(items: readonly T[], query: string): RankedMatch<T>[] {
  const q = (query || "").trim();
  if (!q || items.length === 0) return [];
  const qtoks = scopedQueryTokens(q);
  const qset = new Set(qtoks);
  if (qset.size === 0) return [];
  const qNorm = normalizeAr(q);

  // Raw Arabic query words -> their candidate base forms (for the arm).
  const arQcands = new Map<string, Set<string>>();
  for (const m of qNorm.matchAll(/[\u0600-\u06ff]+/g)) {
    if (!arQcands.has(m[0])) arQcands.set(m[0], new Set(arTokenCandidates(m[0])));
  }

  const docs = items.map((item) => {
    const nameToks = new Set(tokenize(item.name));
    const catToks = new Set(tokenize(item.category ?? ""));
    const descToks = new Set(tokenize(item.description ?? ""));
    const tagToks = new Set<string>();
    for (const tag of item.tags ?? []) {
      for (const t of tokenize(tag)) tagToks.add(t);
      for (const m of normalizeAr(tag).matchAll(/[\u0600-\u06ff]+/g)) tagToks.add(stripArPrefix(m[0]));
    }
    // The doc's Arabic tokens (description + category + tags), expanded
    // to candidate base forms with the same stemmer.
    const arDocToks = new Set<string>();
    for (const text of [item.description ?? "", item.category ?? "", (item.tags ?? []).join(" ")]) {
      for (const m of normalizeAr(text).matchAll(/[\u0600-\u06ff]+/g)) {
        for (const c of arTokenCandidates(m[0])) arDocToks.add(c);
      }
    }
    return { item, nameToks, catToks, descToks, tagToks, arDocToks };
  });

  const n = docs.length;
  const idf = new Map<string, number>();
  for (const tok of qset) {
    let df = 0;
    for (const d of docs) {
      if (d.nameToks.has(tok) || d.catToks.has(tok) || d.descToks.has(tok) || d.tagToks.has(tok)) df += 1;
    }
    idf.set(tok, Math.log((n - df + 0.5) / (df + 0.5) + 1));
  }

  const scored: (RankedMatch<T> & { _idx: number })[] = [];
  docs.forEach((d, idx) => {
    let score = 0;
    for (const tok of qset) {
      if (d.nameToks.has(tok)) score += 3 * (idf.get(tok) ?? 0);
      else if (d.catToks.has(tok) || d.descToks.has(tok) || d.tagToks.has(tok)) {
        score += 1 * (idf.get(tok) ?? 0);
      }
    }
    // Arabic-token arm: flat +2.0 per raw Arabic query word whose
    // base-form candidates intersect the doc's Arabic tokens (one word
    // scores once, never once per candidate form).
    for (const cands of arQcands.values()) {
      for (const c of cands) {
        if (d.arDocToks.has(c)) {
          score += 2.0;
          break;
        }
      }
    }
    // Full-name bonus: a query token that IS the whole name outranks a
    // token that is only part of another name.
    const bare = d.item.name.toLowerCase().split("/").pop() ?? "";
    if (qset.has(bare) || qset.has(d.item.name.toLowerCase())) score += 2.0;
    // Exact-name bypass: the full (normalised) name appears verbatim in
    // the query — force-included even if it would not rank.
    const exact = d.item.name.trim().length > 0 && qNorm.includes(normalizeAr(d.item.name));
    if (score > 0 || exact) scored.push({ item: d.item, score, exact, _idx: idx });
  });

  // Same tie-break as the server: score desc, then name asc (code-point
  // order, not locale order) — so client and server rank a tie the same
  // way regardless of corpus/walk order. Exact-name matches with no
  // score sort last by score (they are appended by the bypass, same as
  // the server); exact is kept on the record for callers that need it.
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const an = a.item.name.toLowerCase();
    const bn = b.item.name.toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    return a._idx - b._idx;
  });
  return scored.map(({ item, score, exact }) => ({ item, score, exact }));
}

/** Ranked items only (no scores) — the shape pages consume. */
export function rankedSearch<T extends MatchableItem>(items: readonly T[], query: string): T[] {
  return matchItems(items, query).map((m) => m.item);
}
