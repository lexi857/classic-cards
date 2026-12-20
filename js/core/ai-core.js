// Classic Cards — ai-core.js
// Shared contract every game's AI must follow. Individual games (e.g.
// games/crazy-eights.js) implement the actual strategy, but they build
// on top of this so the ground rules can never accidentally be broken:
//
//   1. AI only ever sees what a real player at the table could see.
//   2. AI always plays a fully legal move.
//   3. Difficulty changes *skill*, never luck — the AI never gets to
//      peek at the deck or bend the shuffle in its favor.
//   4. At a given difficulty, AI should still vary its play — never
//      the same deterministic line twice in a row.

export const DIFFICULTY = Object.freeze({
  EASY: "easy",
  MEDIUM: "medium",
  HARD: "hard",
});

/**
 * Wraps a game's true state and strips anything the given AI seat
 * shouldn't see (opponents' hands, the undealt deck order, etc).
 * Each game defines `visibilityRules` describing what's public vs.
 * seat-only vs. hidden; this just applies that mask generically.
 *
 * @param {object} fullState - the authoritative game state
 * @param {number} seat - which seat this AI is playing
 * @param {object} visibilityRules - { public: string[], perSeat: string[] }
 */
export function toPlayerView(fullState, seat, visibilityRules) {
  const view = {};
  for (const key of visibilityRules.public) {
    view[key] = fullState[key];
  }
  for (const key of visibilityRules.perSeat) {
    view[key] = fullState[key]?.[seat];
  }
  return view;
}

/**
 * Picks among several legal, difficulty-appropriate candidate moves so
 * the AI doesn't play identically every time. `weightedMoves` is an
 * array of { move, weight } where higher weight = more likely.
 * A game's strategy function decides *which* moves are even candidates
 * for a given difficulty — this just adds natural variation among them.
 */
export function pickWeighted(weightedMoves) {
  const total = weightedMoves.reduce((sum, m) => sum + m.weight, 0);
  let roll = Math.random() * total;
  for (const entry of weightedMoves) {
    roll -= entry.weight;
    if (roll <= 0) return entry.move;
  }
  return weightedMoves[weightedMoves.length - 1].move;
}

/**
 * Small helper so games can express "sometimes make the human-beginner
 * mistake" on Easy, or "occasionally miss the optimal line" on Medium,
 * without hardcoding randomness logic per game.
 */
export function chance(probability) {
  return Math.random() < probability;
}

/**
 * Base class games can extend for their specific strategy. Not required
 * — plain functions work too — but gives a consistent shape.
 */
export class GameAI {
  constructor(seat, difficulty) {
    this.seat = seat;
    this.difficulty = difficulty;
  }

  /**
   * Must be implemented by the game. Receives only a player-view of
   * state (see toPlayerView) and the list of currently legal moves,
   * and must return exactly one of those legal moves.
   */
  chooseMove(_playerView, _legalMoves) {
    throw new Error("GameAI.chooseMove must be implemented by the game");
  }
}
