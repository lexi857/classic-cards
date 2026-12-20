// Classic Cards — core/meld-logic.js
// Shared by Rummy and Gin Rummy: what counts as a valid set or run, and
// (for Gin Rummy specifically) finding the arrangement of melds that
// minimizes deadwood — the combinatorial piece that directly determines
// scoring, so it's worth getting right and testing hard.

import { RANK_VALUE } from "./deck.js";

function checkConsecutive(values) {
  const sorted = [...values].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] !== sorted[i - 1] + 1) return false;
  }
  return new Set(sorted).size === sorted.length;
}

export function isRun(cards) {
  if (cards.length < 3) return false;
  if (!cards.every((c) => c.suit === cards[0].suit)) return false;
  const ranks = cards.map((c) => RANK_VALUE[c.rank]);
  if (checkConsecutive(ranks)) return true;
  if (cards.some((c) => c.rank === "A")) {
    const altRanks = ranks.map((v) => (v === 1 ? 14 : v));
    if (checkConsecutive(altRanks)) return true;
  }
  return false;
}

export function isSet(cards) {
  if (cards.length < 3 || cards.length > 4) return false;
  if (!cards.every((c) => c.rank === cards[0].rank)) return false;
  return new Set(cards.map((c) => c.suit)).size === cards.length;
}

export function isValidMeld(cards) {
  return isSet(cards) || isRun(cards);
}

export function canLayOff(meld, card) {
  return isValidMeld([...meld, card]);
}

export function cardPoints(card) {
  if (card.rank === "A") return 1;
  if (["J", "Q", "K"].includes(card.rank)) return 10;
  return parseInt(card.rank, 10);
}

export function handValue(hand) {
  return hand.reduce((sum, c) => sum + cardPoints(c), 0);
}

// Greedy meld finder: longer/rarer melds first, no card reused across
// two melds. Good enough for a casual AI (Rummy uses this directly for
// "what can I lay down this turn") but NOT optimal — Gin Rummy needs
// the true minimum-deadwood arrangement below instead.
export function findGreedyMelds(hand) {
  const used = new Set();
  const melds = [];

  const bySuit = {};
  for (const c of hand) {
    bySuit[c.suit] = bySuit[c.suit] || [];
    bySuit[c.suit].push(c);
  }
  const runCandidates = [];
  for (const suit in bySuit) {
    const cards = [...bySuit[suit]].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
    for (let len = cards.length; len >= 3; len--) {
      for (let i = 0; i + len <= cards.length; i++) {
        const slice = cards.slice(i, i + len);
        if (isRun(slice)) runCandidates.push(slice);
      }
    }
  }

  const byRank = {};
  for (const c of hand) {
    byRank[c.rank] = byRank[c.rank] || [];
    byRank[c.rank].push(c);
  }
  const setCandidates = [];
  for (const rank in byRank) {
    const cards = byRank[rank];
    if (cards.length >= 3) setCandidates.push(cards);
    if (cards.length === 4) setCandidates.push(cards.slice(0, 3));
  }

  const all = [...runCandidates, ...setCandidates].sort((a, b) => b.length - a.length);
  for (const candidate of all) {
    if (candidate.some((c) => used.has(c.uid))) continue;
    melds.push(candidate);
    for (const c of candidate) used.add(c.uid);
  }
  return melds;
}

// Every valid set or run that exists anywhere in the hand (heavily
// overlapping — a card can appear in many candidates). Feeds the
// optimal-arrangement search below.
function findAllMeldCandidates(hand) {
  const candidates = [];

  const bySuit = {};
  for (const c of hand) {
    bySuit[c.suit] = bySuit[c.suit] || [];
    bySuit[c.suit].push(c);
  }
  for (const suit in bySuit) {
    const cards = [...bySuit[suit]].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank]);
    for (let len = 3; len <= cards.length; len++) {
      for (let i = 0; i + len <= cards.length; i++) {
        const slice = cards.slice(i, i + len);
        if (isRun(slice)) candidates.push(slice);
      }
    }
  }

  const byRank = {};
  for (const c of hand) {
    byRank[c.rank] = byRank[c.rank] || [];
    byRank[c.rank].push(c);
  }
  for (const rank in byRank) {
    const cards = byRank[rank];
    if (cards.length === 3) candidates.push(cards);
    if (cards.length === 4) {
      candidates.push(cards);
      for (let i = 0; i < 4; i++) {
        candidates.push(cards.filter((_, idx) => idx !== i));
      }
    }
  }

  return candidates;
}

/**
 * Finds the meld arrangement that minimizes deadwood (maximizes total
 * point-value successfully melded), trying every combination of
 * non-overlapping candidate melds. Hand sizes here are small (10-11
 * cards), so an exhaustive branch-and-bound search is instant — no
 * need for a heuristic that could get the score wrong.
 *
 * Returns { melds, deadwood: Card[], deadwoodValue: number }.
 */
export function bestMeldArrangement(hand) {
  const candidates = findAllMeldCandidates(hand);
  candidates.sort((a, b) => handValue(b) - handValue(a));

  let best = { melds: [], meldedUids: new Set(), meldedValue: 0 };

  function search(index, chosenMelds, usedUids, currentValue) {
    if (currentValue > best.meldedValue) {
      best = { melds: chosenMelds.slice(), meldedUids: new Set(usedUids), meldedValue: currentValue };
    }
    if (index >= candidates.length) return;

    let remainingMax = currentValue;
    for (let i = index; i < candidates.length; i++) remainingMax += handValue(candidates[i]);
    if (remainingMax <= best.meldedValue) return;

    const candidate = candidates[index];
    const overlaps = candidate.some((c) => usedUids.has(c.uid));

    if (!overlaps) {
      const addedValue = handValue(candidate);
      for (const c of candidate) usedUids.add(c.uid);
      chosenMelds.push(candidate);
      search(index + 1, chosenMelds, usedUids, currentValue + addedValue);
      chosenMelds.pop();
      for (const c of candidate) usedUids.delete(c.uid);
    }

    search(index + 1, chosenMelds, usedUids, currentValue);
  }

  search(0, [], new Set(), 0);

  const deadwood = hand.filter((c) => !best.meldedUids.has(c.uid));
  return { melds: best.melds, deadwood, deadwoodValue: handValue(deadwood) };
}
