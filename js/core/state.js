// Classic Cards — state.js
// Single source of truth for anything that needs to persist across visits:
// app-level settings, and per-game settings/house-rules/last-used options.
// Everything lives in localStorage so single-player works fully offline.

const STORAGE_KEY = "classicCards.v1";

const DEFAULT_STATE = {
  app: {
    music: true,
    soundEffects: true,
  },
  // One entry per game id. Filled in lazily as each game's settings
  // module registers its own defaults — see games/<game>.js.
  games: {},
  scores: {
    // gameId -> { highestScore }
  },
  // Free-form per-game persistent data that isn't a "setting" (e.g. a
  // betting game's chip bankroll). gameId -> { key: value }
  data: {},
};

function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STATE);
    const parsed = JSON.parse(raw);
    // Shallow-merge so new default fields introduced later don't get lost
    // for players with existing saved state.
    return {
      app: { ...DEFAULT_STATE.app, ...parsed.app },
      games: { ...parsed.games },
      scores: { ...parsed.scores },
      data: { ...parsed.data },
    };
  } catch (err) {
    console.warn("Classic Cards: could not read saved state, resetting.", err);
    return structuredClone(DEFAULT_STATE);
  }
}

let state = load();

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export const State = {
  get app() {
    return state.app;
  },

  setAppSetting(key, value) {
    state.app[key] = value;
    save();
  },

  getGameSettings(gameId, defaults = {}) {
    if (!state.games[gameId]) {
      state.games[gameId] = { ...defaults };
      save();
    }
    return state.games[gameId];
  },

  setGameSettings(gameId, settings) {
    state.games[gameId] = { ...state.games[gameId], ...settings };
    save();
  },

  getHighestScore(gameId) {
    return state.scores[gameId]?.highestScore ?? 0;
  },

  recordScore(gameId, score) {
    const current = state.scores[gameId]?.highestScore ?? 0;
    if (score > current) {
      state.scores[gameId] = { highestScore: score };
      save();
    }
  },

  reset() {
    state = structuredClone(DEFAULT_STATE);
    save();
  },

  // Generic per-game persistent value — e.g. a betting game's chip
  // bankroll, which needs to survive between visits but isn't a
  // "setting" the player configures.
  getGameData(gameId, key, defaultValue) {
    const value = state.data[gameId]?.[key];
    return value === undefined ? defaultValue : value;
  },

  setGameData(gameId, key, value) {
    state.data[gameId] = { ...state.data[gameId], [key]: value };
    save();
  },
};
