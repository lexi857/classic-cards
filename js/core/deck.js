// Classic Cards — deck.js
// One shared, correct definition of a standard 52-card deck.
// Every game imports from here instead of redefining cards, so a fix or
// improvement here (e.g. shuffle quality) benefits every game at once.

export const SUITS = ["spades", "hearts", "clubs", "diamonds"];
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

export const SUIT_SYMBOL = {
  spades: "♠",
  hearts: "♥",
  clubs: "♣",
  diamonds: "♦",
};

export const RED_SUITS = new Set(["hearts", "diamonds"]);

// Rank value for games that need simple high-card comparison (War-style).
// Games with their own ranking (e.g. Poker hands) do their own evaluation.
export const RANK_VALUE = Object.fromEntries(RANKS.map((r, i) => [r, i + 1]));

let nextCardUid = 1;

/**
 * Creates one fresh standard 52-card deck (unshuffled, in suit/rank order).
 * Each card gets a unique `uid` so the DOM/animation layer can track a
 * specific physical card across moves, independent of rank/suit.
 */
export function createDeck() {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({
        uid: nextCardUid++,
        suit,
        rank,
        color: RED_SUITS.has(suit) ? "red" : "black",
        faceUp: false,
      });
    }
  }
  return deck;
}

/**
 * Fisher-Yates shuffle, in place, using crypto-quality randomness where
 * available. Returns the same array for convenient chaining.
 */
export function shuffle(deck) {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function randomInt(maxExclusive) {
  if (window.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return buf[0] % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

/** Deals `count` cards off the top of `deck` (mutates deck) and returns them. */
export function deal(deck, count = 1) {
  return deck.splice(0, count);
}

/** Builds N empty hands, useful before dealing a full round. */
export function createHands(playerCount) {
  return Array.from({ length: playerCount }, () => []);
}

export function cardLabel(card) {
  return `${card.rank}${SUIT_SYMBOL[card.suit]}`;
}
