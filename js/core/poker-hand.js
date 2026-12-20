// Classic Cards — core/poker-hand.js
// Evaluates and compares standard 5-card poker hands. Shared by any game
// that needs poker hand rankings (Five Card Draw now, Texas Hold'em
// later — Hold'em will call evaluateHand on each of the C(7,5)=21
// possible 5-card combinations from its 7 cards and keep the best one).

const RANK_ORDER = ["2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K", "A"];
export const POKER_RANK_VALUE = Object.fromEntries(RANK_ORDER.map((r, i) => [r, i + 2])); // 2..14, Ace high
const RANK_NUM = POKER_RANK_VALUE;

export const HAND_NAMES = [
  "High Card",
  "One Pair",
  "Two Pair",
  "Three of a Kind",
  "Straight",
  "Flush",
  "Full House",
  "Four of a Kind",
  "Straight Flush",
  "Royal Flush",
];

/**
 * Evaluates exactly 5 cards and returns a comparable result:
 *   { category: 0-9 (see HAND_NAMES), name: string, tiebreakers: number[] }
 * Higher category wins; if equal, compare tiebreakers element-by-element
 * (both arrays are the same length for hands landing in the same
 * category) — first difference decides the winner.
 */
export function evaluateHand(cards) {
  if (cards.length !== 5) throw new Error("evaluateHand requires exactly 5 cards");

  const values = cards.map((c) => RANK_NUM[c.rank]).sort((a, b) => b - a);
  const isFlush = cards.every((c) => c.suit === cards[0].suit);

  const straightHigh = getStraightHigh(values);
  const isStraight = straightHigh !== null;

  // Group by rank: [{ rank, count }], sorted by count desc, then rank desc.
  const counts = {};
  for (const v of values) counts[v] = (counts[v] || 0) + 1;
  const groups = Object.entries(counts)
    .map(([rank, count]) => ({ rank: Number(rank), count }))
    .sort((a, b) => b.count - a.count || b.rank - a.rank);

  const groupTiebreak = groups.flatMap((g) => Array(g.count).fill(g.rank));

  if (isStraight && isFlush) {
    const category = straightHigh === 14 ? 9 : 8; // Ace-high straight flush = Royal
    return { category, name: HAND_NAMES[category], tiebreakers: [straightHigh] };
  }
  if (groups[0].count === 4) {
    return { category: 7, name: HAND_NAMES[7], tiebreakers: groupTiebreak };
  }
  if (groups[0].count === 3 && groups[1]?.count === 2) {
    return { category: 6, name: HAND_NAMES[6], tiebreakers: groupTiebreak };
  }
  if (isFlush) {
    return { category: 5, name: HAND_NAMES[5], tiebreakers: values };
  }
  if (isStraight) {
    return { category: 4, name: HAND_NAMES[4], tiebreakers: [straightHigh] };
  }
  if (groups[0].count === 3) {
    return { category: 3, name: HAND_NAMES[3], tiebreakers: groupTiebreak };
  }
  if (groups[0].count === 2 && groups[1]?.count === 2) {
    return { category: 2, name: HAND_NAMES[2], tiebreakers: groupTiebreak };
  }
  if (groups[0].count === 2) {
    return { category: 1, name: HAND_NAMES[1], tiebreakers: groupTiebreak };
  }
  return { category: 0, name: HAND_NAMES[0], tiebreakers: values };
}

// Returns the high card of the straight (14 for A-K-Q-J-10, 5 for the
// wheel A-2-3-4-5 where Ace plays low), or null if not a straight.
function getStraightHigh(sortedDescValues) {
  const unique = [...new Set(sortedDescValues)];
  if (unique.length !== 5) return null;

  if (unique[0] - unique[4] === 4) return unique[0]; // normal straight

  // Wheel: A,5,4,3,2 sorted desc is [14,5,4,3,2]
  if (unique[0] === 14 && unique[1] === 5 && unique[2] === 4 && unique[3] === 3 && unique[4] === 2) {
    return 5;
  }
  return null;
}

/** Returns 1 if handA wins, -1 if handB wins, 0 if it's a tie. */
export function compareHands(handA, handB) {
  if (handA.category !== handB.category) return handA.category > handB.category ? 1 : -1;
  for (let i = 0; i < handA.tiebreakers.length; i++) {
    if (handA.tiebreakers[i] !== handB.tiebreakers[i]) {
      return handA.tiebreakers[i] > handB.tiebreakers[i] ? 1 : -1;
    }
  }
  return 0;
}

/** Rough 0-1 strength estimate, used by AI decision heuristics. */
export function handStrength(hand) {
  return (hand.category + hand.tiebreakers[0] / 14) / HAND_NAMES.length;
}

/**
 * Finds the best possible 5-card hand out of any 5+ cards (e.g. 2 hole
 * cards + 5 community cards in Hold'em). Tries every 5-card combination
 * and keeps the best, using compareHands to decide. With exactly 5
 * cards there's only one combination, so this also works as a drop-in
 * replacement for evaluateHand when card count varies by game stage.
 */
export function bestHand(cards) {
  if (cards.length === 5) return evaluateHand(cards);
  if (cards.length < 5) throw new Error("bestHand requires at least 5 cards");

  let best = null;
  for (const combo of combinations(cards, 5)) {
    const hand = evaluateHand(combo);
    if (!best || compareHands(hand, best) > 0) best = hand;
  }
  return best;
}

function combinations(arr, k) {
  const results = [];
  const combo = [];
  function build(start) {
    if (combo.length === k) {
      results.push(combo.slice());
      return;
    }
    for (let i = start; i < arr.length; i++) {
      combo.push(arr[i]);
      build(i + 1);
      combo.pop();
    }
  }
  build(0);
  return results;
}
