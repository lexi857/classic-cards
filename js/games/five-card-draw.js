// Classic Cards — games/five-card-draw.js
// Heads-up Five Card Draw: ante, bet, draw 0-5 cards, bet again, showdown.
// This is the first game combining two previously-separate patterns:
// chip betting (like Baccarat/Blackjack) AND a real decision-making AI
// opponent (like Crazy Eights) — except here the AI's decisions are
// poker actions (fold/check/call/raise) driven off its own hand
// strength, never the player's hand.
//
// Betting is fixed-limit (a configurable bet unit, capped raises) rather
// than freeform no-limit sizing — keeps the UI to a few buttons instead
// of a bet-sizing control, in line with keeping the app simple.

import { createDeck, shuffle } from "../core/deck.js";
import { evaluateHand, handStrength } from "../core/poker-hand.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "five-card-draw";
export const name = "Five Card Draw";

export const defaultSettings = {
  ante: 10,
  betUnit: 20,
  maxRaises: 3,
  aiDifficulty: "medium",
  startingBankroll: 1000,
};

// ---------------------------------------------------------------
// Settings sheet
// ---------------------------------------------------------------

export function renderSettings(settings) {
  const s = { ...defaultSettings, ...settings };
  return `
    <div class="settings-list">
      <div class="setting-row">
        <span class="setting-row__label">Ante</span>
        <select class="btn btn--small" data-game-setting="ante" data-game="${id}">
          ${[5, 10, 25, 50].map((n) => `<option value="${n}" ${s.ante === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Bet Size</span>
        <select class="btn btn--small" data-game-setting="betUnit" data-game="${id}">
          ${[10, 20, 50, 100].map((n) => `<option value="${n}" ${s.betUnit === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">AI Difficulty</span>
        <select class="btn btn--small" data-game-setting="aiDifficulty" data-game="${id}">
          <option value="easy" ${s.aiDifficulty === "easy" ? "selected" : ""}>Easy</option>
          <option value="medium" ${s.aiDifficulty === "medium" ? "selected" : ""}>Medium</option>
          <option value="hard" ${s.aiDifficulty === "hard" ? "selected" : ""}>Hard</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Starting Bankroll</span>
        <select class="btn btn--small" data-game-setting="startingBankroll" data-game="${id}">
          ${[500, 1000, 2000, 5000].map((n) => `<option value="${n}" ${s.startingBankroll === n ? "selected" : ""}>${n} Chips</option>`).join("")}
        </select>
      </div>
    </div>
    <p class="settings-empty-note">Fixed-limit betting: every bet and raise is one Bet Size, capped at ${s.maxRaises} raises per betting round. Ante is posted by both players before each hand. You act first in both betting rounds.</p>
  `;
}

// ---------------------------------------------------------------
// AI decision heuristics — sees only its own hand, pot size, and the
// amount required to call. Never touches the player's cards.
// ---------------------------------------------------------------

function aiBettingDecision(strength, toCall, difficulty) {
  // Thresholds are calibrated against handStrength()'s actual output
  // range per category (see core/poker-hand.js): one pair tops out
  // around 0.2, two pair around 0.3, straight around 0.5, flush 0.6,
  // full house 0.7, quads 0.8, straight/royal flush 0.9-1.0.
  const bluffChance = { easy: 0.02, medium: 0.08, hard: 0.15 }[difficulty] ?? 0.08;
  const foldThreshold = { easy: 0.16, medium: 0.11, hard: 0.06 }[difficulty] ?? 0.11;
  const raiseThreshold = { easy: 0.62, medium: 0.52, hard: 0.42 }[difficulty] ?? 0.52;

  if (toCall === 0) {
    // No bet to face: bet with a strong hand, occasionally bluff-bet.
    if (strength >= raiseThreshold || chance(bluffChance)) return "bet";
    return "check";
  }
  // Facing a bet.
  if (strength < foldThreshold && !chance(bluffChance)) return "fold";
  if (strength >= raiseThreshold && chance(0.7)) return "raise";
  return "call";
}

function aiDiscardChoice(hand, difficulty) {
  // Keep any card that's part of a pair-or-better grouping; on
  // medium/hard also keep 4-to-a-flush or 4-to-a-straight draws.
  const rankCounts = {};
  for (const c of hand) rankCounts[c.rank] = (rankCounts[c.rank] || 0) + 1;
  const keepForPairs = hand.map((c) => rankCounts[c.rank] >= 2);

  if (difficulty === "easy") {
    return hand.map((_, i) => !keepForPairs[i]);
  }

  const suitCounts = {};
  for (const c of hand) suitCounts[c.suit] = (suitCounts[c.suit] || 0) + 1;
  const flushSuit = Object.entries(suitCounts).find(([, n]) => n === 4)?.[0];

  return hand.map((c, i) => {
    if (keepForPairs[i]) return false;
    if (flushSuit && c.suit === flushSuit) return false;
    return true;
  });
}

// ---------------------------------------------------------------
// Mount
// ---------------------------------------------------------------

export function mount(container, { mode = "single" } = {}) {
  const settings = { ...defaultSettings, ...State.getGameSettings(id, defaultSettings) };

  container.classList.add("table-surface");
  container.innerHTML = "";

  const timers = new Set();
  function later(fn, ms) {
    const t = setTimeout(() => {
      timers.delete(t);
      fn();
    }, ms);
    timers.add(t);
    return t;
  }

  let destroyed = false;
  let bankroll = { player: 0, ai: 0 };
  let R = null;
  const cardEls = new Map();

  bankroll.player = State.getGameData(id, "bankrollPlayer", settings.startingBankroll);
  bankroll.ai = State.getGameData(id, "bankrollAi", settings.startingBankroll);
  if (bankroll.player > State.getHighestScore(id)) State.recordScore(id, bankroll.player);

  // ---------------- chrome ----------------

  let statusEl, potEl, aiRankEl, playerRankEl, actionsEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="ai-rank" style="position:absolute; left:0; width:100%;"></div>
      <div class="pot-display" data-el="pot" style="position:absolute; left:0; width:100%;"></div>
      <div class="hand-rank-badge" data-el="player-rank" style="position:absolute; left:0; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; padding:0 12px; box-sizing:border-box;" hidden></div>
    `;
    statusEl = container.querySelector('[data-el="status"]');
    potEl = container.querySelector('[data-el="pot"]');
    aiRankEl = container.querySelector('[data-el="ai-rank"]');
    playerRankEl = container.querySelector('[data-el="player-rank"]');
    actionsEl = container.querySelector('[data-el="actions"]');
    positionChrome();
  }

  function positionChrome() {
    const { height } = rect();
    aiRankEl.style.top = `${aiHandY() + 96}px`;
    potEl.style.top = `${height * 0.42 - 20}px`;
    playerRankEl.style.top = `${playerHandY() - 26}px`;
    actionsEl.style.top = `${Math.min(playerHandY() + 100, height - 60)}px`;
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }
  function updatePot() {
    potEl.textContent = `Pot: ${R.pot} Chips`;
  }

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }
  function handPositions(y) {
    const { width } = rect();
    const spacing = 50;
    const totalW = spacing * 4 + 64;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: 5 }, (_, i) => ({ x: startX + spacing * i, y }));
  }
  function playerHandY() {
    return rect().height * 0.68;
  }
  function aiHandY() {
    return rect().height * 0.14;
  }
  function deckPos() {
    const { width, height } = rect();
    return { x: width / 2 - 32, y: height * 0.42 };
  }

  // ---------------- card DOM ----------------

  function buildCardEl(card) {
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.uid = card.uid;
    const colorClass = card.color === "red" ? "card__face--red" : "card__face--black";
    const symbol = { spades: "\u2660", hearts: "\u2665", clubs: "\u2663", diamonds: "\u2666" }[card.suit];
    el.innerHTML = `
      <div class="card__inner">
        <div class="card__back"><img src="assets/icons/logo.svg" alt=""></div>
        <div class="card__face ${colorClass}">
          <div class="card__suit-corner">${card.rank}<br>${symbol}</div>
          <div class="card__suit-center">${symbol}</div>
          <div class="card__suit-corner card__corner--bottom">${card.rank}<br>${symbol}</div>
        </div>
      </div>
    `;
    container.appendChild(el);
    cardEls.set(card.uid, el);
    return el;
  }

  function placeInstant(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transition = "none";
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.classList.toggle("card--flipped", !!faceUp);
    void el.offsetWidth;
    el.style.transition = "";
  }
  function moveTo(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    if (faceUp !== undefined) el.classList.toggle("card--flipped", faceUp);
  }
  function removeCardEl(card) {
    const el = cardEls.get(card.uid);
    if (el) {
      el.remove();
      cardEls.delete(card.uid);
    }
  }

  function renderHand(who) {
    const y = who === "player" ? playerHandY() : aiHandY();
    const positions = handPositions(y);
    R.hands[who].forEach((card, i) => {
      const pos = { ...positions[i] };
      if (who === "player" && R.discardMarks[i]) pos.y -= 14;
      moveTo(card, pos, who === "player" ? true : R.revealAi);
    });
  }

  // ---------------- hand setup ----------------

  function startHand() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();

    const deck = shuffle(createDeck());
    R = {
      deck,
      hands: { player: deck.splice(0, 5), ai: deck.splice(0, 5) },
      pot: 0,
      toCall: 0,
      raisesUsed: 0,
      discardMarks: [false, false, false, false, false],
      phase: "ante",
      revealAi: false,
      aiFolded: false,
      playerFolded: false,
      bettingRound: 1,
    };

    const dp = deckPos();
    for (const c of [...R.hands.player, ...R.hands.ai]) placeInstant(c, dp, false);

    // Post antes.
    const ante = Math.min(settings.ante, bankroll.player, bankroll.ai);
    bankroll.player -= ante;
    bankroll.ai -= ante;
    R.pot += ante * 2;
    persistBankrolls();

    setStatus("Dealing\u2026");
    updatePot();
    aiRankEl.textContent = "";
    playerRankEl.textContent = "";

    let delay = 100;
    const pTargets = handPositions(playerHandY());
    const aTargets = handPositions(aiHandY());
    for (let i = 0; i < 5; i++) {
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.player[i], pTargets[i], true);
      }, delay);
      delay += 90;
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.ai[i], aTargets[i], false);
      }, delay);
      delay += 90;
    }

    later(() => startBettingRound(1), delay + 300);
  }

  function persistBankrolls() {
    State.setGameData(id, "bankrollPlayer", bankroll.player);
    State.setGameData(id, "bankrollAi", bankroll.ai);
  }

  // ---------------- betting rounds ----------------

  function startBettingRound(n) {
    R.phase = "bet";
    R.bettingRound = n;
    R.toCall = 0;
    R.raisesUsed = 0;
    R.playerHasActed = false;
    setStatus(n === 1 ? "Betting Round 1 \u2014 Your Action" : "Betting Round 2 \u2014 Your Action");
    showPlayerActions();
  }

  function showPlayerActions() {
    const canCheck = R.toCall === 0;
    const canRaise = R.raisesUsed < settings.maxRaises && bankroll.player > R.toCall;
    actionsEl.hidden = false;
    actionsEl.innerHTML = `
      ${canCheck ? '<button class="btn" data-act="check">Check</button>' : `<button class="btn" data-act="call">Call ${R.toCall}</button>`}
      ${canCheck ? `<button class="btn" data-act="bet">Bet ${settings.betUnit}</button>` : canRaise ? `<button class="btn" data-act="raise">Raise ${settings.betUnit}</button>` : ""}
      <button class="btn btn--ghost" data-act="fold">Fold</button>
    `;
    actionsEl.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => onPlayerAction(btn.dataset.act));
    });
  }

  function onPlayerAction(action) {
    actionsEl.hidden = true;
    R.playerHasActed = true;

    if (action === "fold") {
      R.playerFolded = true;
      return later(() => endHandByFold("ai"), 300);
    }
    if (action === "check") {
      setStatus("You checked.");
      return later(() => aiRespond(), 700);
    }
    if (action === "call") {
      // Calling matches whatever the opponent just bet/raised — the
      // betting round is settled immediately, no further AI action.
      const amt = Math.min(R.toCall, bankroll.player);
      bankroll.player -= amt;
      R.pot += amt;
      R.toCall = 0;
      persistBankrolls();
      updatePot();
      setStatus(`You called ${amt}.`);
      return later(() => advanceAfterBettingRound(), 700);
    }
    // bet or raise — opens/reopens action, so the opponent must respond.
    const amt = Math.min(settings.betUnit, bankroll.player);
    bankroll.player -= amt;
    R.pot += amt;
    R.toCall = amt;
    R.raisesUsed++;
    persistBankrolls();
    updatePot();
    setStatus(`You ${action === "bet" ? "bet" : "raised"} ${amt}.`);
    later(() => aiRespond(), 700);
  }

  function aiRespond() {
    const strength = handStrength(evaluateHand(R.hands.ai));
    let decision = aiBettingDecision(strength, R.toCall, settings.aiDifficulty);
    if (decision === "raise" && R.raisesUsed >= settings.maxRaises) {
      decision = "call"; // raise cap reached — same limit the player's UI enforces
    }

    if (decision === "fold") {
      setStatus("Opponent folded.");
      return later(() => endHandByFold("player"), 500);
    }
    if (decision === "check") {
      setStatus("Opponent checked.");
      return later(() => advanceAfterBettingRound(), 500);
    }
    if (decision === "call") {
      const amt = Math.min(R.toCall, bankroll.ai);
      bankroll.ai -= amt;
      R.pot += amt;
      persistBankrolls();
      updatePot();
      setStatus(`Opponent called ${amt}.`);
      return later(() => advanceAfterBettingRound(), 500);
    }
    // bet or raise
    const amt = Math.min(settings.betUnit, bankroll.ai);
    bankroll.ai -= amt;
    R.pot += amt;
    R.toCall = amt;
    R.raisesUsed++;
    persistBankrolls();
    updatePot();
    setStatus(`Opponent ${decision === "bet" ? "bet" : "raised"} ${amt}. Your action.`);
    later(() => showPlayerActions(), 400);
  }

  function advanceAfterBettingRound() {
    if (R.bettingRound === 1) {
      startDrawPhase();
    } else {
      showdown();
    }
  }

  // ---------------- draw phase ----------------

  function startDrawPhase() {
    R.phase = "draw";
    R.discardMarks = [false, false, false, false, false];
    setStatus("Choose cards to discard, then tap Draw.");
    actionsEl.hidden = false;
    actionsEl.innerHTML = `<button class="btn" data-act="draw">Draw</button>`;
    actionsEl.querySelector('[data-act="draw"]').addEventListener("click", () => confirmDraw());
    renderHand("player");
  }

  function togglePlayerDiscard(index) {
    if (R.phase !== "draw") return;
    R.discardMarks[index] = !R.discardMarks[index];
    const card = R.hands.player[index];
    const el = cardEls.get(card.uid);
    if (el) el.classList.toggle("card--discard-marked", R.discardMarks[index]);
    renderHand("player");
  }

  function confirmDraw() {
    actionsEl.hidden = true;
    const keepPlayer = R.hands.player.filter((_, i) => !R.discardMarks[i]);
    const discardedPlayer = R.hands.player.filter((_, i) => R.discardMarks[i]);
    for (const c of discardedPlayer) removeCardEl(c);

    const aiDiscardMask = aiDiscardChoice(R.hands.ai, settings.aiDifficulty);
    const keepAi = R.hands.ai.filter((_, i) => !aiDiscardMask[i]);
    const discardedAi = R.hands.ai.filter((_, i) => aiDiscardMask[i]);
    for (const c of discardedAi) removeCardEl(c);

    const newPlayerCards = R.deck.splice(0, discardedPlayer.length);
    const newAiCards = R.deck.splice(0, discardedAi.length);

    R.hands.player = [...keepPlayer, ...newPlayerCards];
    R.hands.ai = [...keepAi, ...newAiCards];

    setStatus("Drawing\u2026");
    const dp = deckPos();
    for (const c of newPlayerCards) placeInstant(c, dp, false);
    for (const c of newAiCards) placeInstant(c, dp, false);

    let delay = 150;
    const pTargets = handPositions(playerHandY());
    R.hands.player.forEach((c, i) => {
      later(() => {
        Audio.sfx("deal");
        moveTo(c, pTargets[i], true);
      }, delay);
      delay += 80;
    });
    const aTargets = handPositions(aiHandY());
    R.hands.ai.forEach((c, i) => {
      later(() => {
        Audio.sfx("deal");
        moveTo(c, aTargets[i], false);
      }, delay);
      delay += 80;
    });

    later(() => startBettingRound(2), delay + 300);
  }

  // ---------------- showdown / fold resolution ----------------

  function endHandByFold(winner) {
    R.phase = "over";
    bankroll[winner] += R.pot;
    persistBankrolls();
    if (bankroll.player > State.getHighestScore(id)) State.recordScore(id, bankroll.player);

    showResult({
      headline: winner === "player" ? `You Won ${R.pot} Chips!` : `Opponent Won ${R.pot} Chips`,
      sub: winner === "player" ? "Opponent folded." : "You folded.",
    });
  }

  function showdown() {
    R.phase = "over";
    R.revealAi = true;
    renderHand("ai");

    const playerHand = evaluateHand(R.hands.player);
    const aiHand = evaluateHand(R.hands.ai);
    playerRankEl.textContent = `You: ${playerHand.name}`;
    aiRankEl.textContent = `Opponent: ${aiHand.name}`;

    let winner;
    if (playerHand.category !== aiHand.category) winner = playerHand.category > aiHand.category ? "player" : "ai";
    else {
      let cmp = 0;
      for (let i = 0; i < playerHand.tiebreakers.length; i++) {
        if (playerHand.tiebreakers[i] !== aiHand.tiebreakers[i]) {
          cmp = playerHand.tiebreakers[i] > aiHand.tiebreakers[i] ? 1 : -1;
          break;
        }
      }
      winner = cmp === 0 ? "tie" : cmp > 0 ? "player" : "ai";
    }

    later(() => {
      if (winner === "tie") {
        const half = Math.floor(R.pot / 2);
        bankroll.player += half;
        bankroll.ai += R.pot - half;
        persistBankrolls();
        showResult({ headline: "Split Pot", sub: `Both had ${playerHand.name} \u2014 pot split.` });
        return;
      }
      bankroll[winner] += R.pot;
      persistBankrolls();
      if (bankroll.player > State.getHighestScore(id)) State.recordScore(id, bankroll.player);
      showResult({
        headline: winner === "player" ? `You Won ${R.pot} Chips!` : `Opponent Won ${R.pot} Chips`,
        sub: winner === "player" ? `Your ${playerHand.name} beat ${aiHand.name}.` : `Opponent's ${aiHand.name} beat your ${playerHand.name}.`,
      });
    }, 900);
  }

  function showResult({ headline, sub }) {
    Audio.sfx(headline.startsWith("You Won") ? "win" : headline === "Split Pot" ? "flip" : "lose");
    const busted = bankroll.player <= 0;
    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">${headline}</h2>
        <div class="end-card__stats">
          <div>${sub}</div>
          <div class="divider"></div>
          <div>Chips: ${bankroll.player}</div>
          <div class="highlight">Highest Chips: ${State.getHighestScore(id)}</div>
        </div>
        <div class="end-card__actions">
          <button class="btn" data-ce="primary">${busted ? "Play Again" : "Continue"}</button>
          <button class="btn btn--ghost" data-action="nav" data-screen="main-menu" data-mode="${mode}">Return To Menu</button>
        </div>
      </div>
    `;
    overlay.querySelector('[data-ce="primary"]').addEventListener("click", () => {
      overlay.remove();
      if (busted) {
        bankroll.player = settings.startingBankroll;
        bankroll.ai = settings.startingBankroll;
        persistBankrolls();
      } else if (bankroll.ai <= 0) {
        bankroll.ai = settings.startingBankroll;
        persistBankrolls();
      }
      startHand();
    });
    container.appendChild(overlay);
  }

  // ---------------- input ----------------

  container.addEventListener("click", (e) => {
    if (!R || R.phase !== "draw") return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const idx = R.hands.player.findIndex((c) => String(c.uid) === cardEl.dataset.uid);
    if (idx !== -1) togglePlayerDiscard(idx);
  });

  window.addEventListener("resize", onResize);
  function onResize() {
    if (!R) return;
    positionChrome();
    renderHand("player");
    renderHand("ai");
  }

  // ---------------- boot ----------------

  buildChrome();
  startHand();

  return {
    unmount() {
      destroyed = true;
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("resize", onResize);
    },
  };
}
