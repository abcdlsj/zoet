/**
 * Fuzzy search & scoring engine for the global Cmd/Ctrl+K Command Palette (docs/DESIGN.md §6.4).
 */

export type CommandCategory =
  | "Playback"
  | "Tracks"
  | "Super-Resolution"
  | "Window"
  | "Navigation"
  | "Recent";

export interface CommandItem {
  id: string;
  label: string;
  subtitle?: string;
  category: CommandCategory;
  shortcut?: string;
  keywords?: string[];
  active?: boolean;
  disabled?: boolean;
  run: () => void | Promise<void>;
}

export interface ScoredCommand {
  item: CommandItem;
  score: number;
}

/**
 * Computes a deterministic relevance score for a query against a candidate text.
 * Returns `-1` when not all characters match in order.
 */
export function fuzzyScoreText(query: string, candidate: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const text = candidate.toLowerCase();
  if (!text) return -1;

  if (text === q) return 1000;
  if (text.startsWith(q)) return 850 - Math.min(100, text.length - q.length);

  const exactIdx = text.indexOf(q);
  if (exactIdx !== -1) {
    const prev = exactIdx > 0 ? text[exactIdx - 1] : " ";
    const atWordStart = /[\s·/(\-_:]/.test(prev);
    return (atWordStart ? 720 : 580) - Math.min(80, exactIdx);
  }

  // Ordered subsequence match with word-boundary and consecutive-run bonuses.
  let qi = 0;
  let score = 0;
  let consecutive = 0;
  let firstMatch = -1;

  for (let ti = 0; ti < text.length && qi < q.length; ti++) {
    if (text[ti] === q[qi]) {
      if (firstMatch === -1) firstMatch = ti;
      consecutive++;
      score += 12 + consecutive * 8;
      if (ti === 0 || /[\s·/(\-_:]/.test(text[ti - 1])) {
        score += 24;
      }
      qi++;
    } else {
      consecutive = 0;
    }
  }

  if (qi < q.length) return -1;
  return Math.max(1, score - Math.min(60, firstMatch));
}

/**
 * Filters and ranks commands for a multi-token query. Every whitespace-separated token must match
 * at least one searchable field (label, subtitle, category, or keywords).
 */
export function filterCommands(items: readonly CommandItem[], query: string): CommandItem[] {
  const tokens = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return items.filter((item) => !item.disabled);
  }

  const scored: ScoredCommand[] = [];
  for (const item of items) {
    if (item.disabled) continue;

    let total = 0;
    let matchedAll = true;
    for (const token of tokens) {
      const labelScore = fuzzyScoreText(token, item.label);
      const subScore = item.subtitle ? fuzzyScoreText(token, item.subtitle) * 0.72 : -1;
      const catScore = fuzzyScoreText(token, item.category) * 0.55;
      let kwScore = -1;
      if (item.keywords) {
        for (const kw of item.keywords) {
          const s = fuzzyScoreText(token, kw) * 0.8;
          if (s > kwScore) kwScore = s;
        }
      }

      const best = Math.max(labelScore, subScore, catScore, kwScore);
      if (best < 0) {
        matchedAll = false;
        break;
      }
      total += best;
    }

    if (matchedAll) {
      scored.push({ item, score: total });
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.item);
}
