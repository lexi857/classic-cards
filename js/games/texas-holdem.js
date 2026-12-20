// Classic Cards — games/texas-holdem.js
// Heads-up Texas Hold'em with the real heads-up positional rule: the
// button posts the small blind and acts FIRST preflop but LAST on every
// street after that (flop/turn/river) — a detail many simplified
// implementations get wrong.
//
// Betting is fixed-limit, matching real Limit Hold'em structure: bets
// are one "small bet" (= big blind) preflop/flop, and one "big bet"
// (= 2x big blind) on the turn/river, capped at a configurable number
// of raises per street.

import { createDeck, shuffle } from "../core/deck.js";
import { bestHand, handStrength, POKER_RANK_VALUE } from "../core/poker-hand.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "texas-holdem";
export const name = "Texas Hold\u2019em";

export const defaultSettings = {
  bigBlind: 20, // small blind is always half the big blind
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
        <span class="setting-row__label">Big Blind</span>
        <select class="btn btn--small" data-game-setting="bigBlind" data-game="${id}">
          ${[10, 20, 50, 100].map((n) => `<option value="${n}" ${s.bigBlind === n ? "selected" : ""}>${n}</option>`).join("")}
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
    <p class="settings-empty-note">Fixed-limit betting: bets/raises are one Big Blind preflop and on the flop, two Big Blinds on the turn and river, capped at ${s.maxRaises} raises per street. The button (which alternates each hand) posts the small blind (half the Big Blind) and acts first before the flop but last on every street after that \u2014 the standard heads-up rule.</p>
  `;
}

// ---------------------------------------------------------------
// AI heuristics
// ---------------------------------------------------------------

function preflopStrength(holeCards) {
  const v1 = POKER_RANK_VALUE[holeCards[0].rank];
  const v2 = POKER_RANK_VALUE[holeCards[1].rank];
  const hi = Math.max(v1, v2);
  const lo = Math.min(v1, v2);
  let score = (hi / 14) * 0.5 + (lo / 14) * 0.3;
  if (v1 === v2) score += 0.35 + (hi / 14) * 0.15;
  if (holeCards[0].suit === holeCards[1].suit) score += 0.08;
  const gap = hi - lo;
  if (gap === 1) score += 0.06;
  else if (gap === 2) score += 0.03;
  return Math.min(score, 1);
}

function aiBettingDecision(strength, toCall, difficulty) {
  // Same calibration approach as Five Card Draw: thresholds are tuned
  // against handStrength()'s actual per-category output range.
  const bluffChance = { easy: 0.02, medium: 0.08, hard: 0.15 }[difficulty] ?? 0.08;
  const foldThreshold = { easy: 0.16, medium: 0.11, hard: 0.06 }[difficulty] ?? 0.11;
  const raiseThreshold = { easy: 0.62, medium: 0.52, hard: 0.42 }[difficulty] ?? 0.52;

  if (toCall === 0) {
    if (strength >= raiseThreshold || chance(bluffChance)) return "bet";
    return "check";
  }
  if (strength < foldThreshold && !chance(bluffChance)) return "fold";
  if (strength >= raiseThreshold && chance(0.7)) return "raise";
  return "call";
}

// ---------------------------------------------------------------
// Mount
// ---------------------------------------------------------------

export function mount(container, { mode = "single" } = {}) {
  const settings = { ...defaultSettings, ...State.getGameSettings(id, defaultSettings) };
  const smallBlind = Math.round(settings.bigBlind / 2);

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
  let buttonIsPlayer = true;
  let R = null;
  const cardEls = new Map();

  bankroll.player = State.getGameData(id, "bankrollPlayer", settings.startingBankroll);
  bankroll.ai = State.getGameData(id, "bankrollAi", settings.startingBankroll);
  if (bankroll.player > State.getHighestScore(id)) State.recordScore(id, bankroll.player);

  // ---------------- chrome ----------------

  let statusEl, potEl, aiRankEl, playerRankEl, actionsEl, communityLabelEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="ai-rank" style="position:absolute; left:0; width:100%;"></div>
      <div class="hand-rank-badge" data-el="community-label" style="position:absolute; left:0; width:100%;"></div>
      <div class="pot-display" data-el="pot" style="position:absolute; left:0; width:100%;"></div>
      <div class="hand-rank-badge" data-el="player-rank" style="position:absolute; left:0; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; padding:0 12px; box-sizing:border-box;" hidden></div>
    `;
    statusEl = container.querySelector('[data-el="status"]');
    potEl = container.querySelector('[data-el="pot"]');
    aiRankEl = container.querySelector('[data-el="ai-rank"]');
    playerRankEl = container.querySelector('[data-el="player-rank"]');
    communityLabelEl = container.querySelector('[data-el="community-label"]');
    actionsEl = container.querySelector('[data-el="actions"]');
    positionChrome();
  }

  function positionChrome() {
    const { height } = rect();
    aiRankEl.style.top = `${aiHandY() + 96}px`;
    communityLabelEl.style.top = `${communityY() - 22}px`;
    potEl.style.top = `${communityY() + 74}px`;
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
  function holePositions(y) {
    const { width } = rect();
    const spacing = 50;
    const totalW = spacing + 64;
    const startX = width / 2 - totalW / 2;
    return [
      { x: startX, y },
      { x: startX + spacing, y },
    ];
  }
  function communityPositions() {
    const { width } = rect();
    const spacing = 50;
    const totalW = spacing * 4 + 64;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: 5 }, (_, i) => ({ x: startX + spacing * i, y: communityY() }));
  }
  function playerHandY() {
    return rect().height * 0.7;
  }
  function aiHandY() {
    return rect().height * 0.08;
  }
  function communityY() {
    return rect().height * 0.36;
  }
  function deckPos() {
    const { width, height } = rect();
    return { x: width / 2 - 32, y: height * 0.36 };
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

  // ---------------- hand setup ----------------

  function startHand() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();

    const deck = shuffle(createDeck());
    R = {
      deck,
      hole: { player: deck.splice(0, 2), ai: deck.splice(0, 2) },
      community: [],
      pot: 0,
      betLevel: 0,
      contributed: { player: 0, ai: 0 },
      raisesUsed: 0,
      street: "preflop",
      revealAi: false,
      allIn: false,
    };

    const dp = deckPos();
    for (const c of [...R.hole.player, ...R.hole.ai]) placeInstant(c, dp, false);

    const buttonKey = buttonIsPlayer ? "player" : "ai";
    const otherKey = buttonIsPlayer ? "ai" : "player";
    const sb = Math.min(smallBlind, bankroll[buttonKey]);
    const bb = Math.min(settings.bigBlind, bankroll[otherKey]);
    bankroll[buttonKey] -= sb;
    bankroll[otherKey] -= bb;
    R.contributed[buttonKey] = sb;
    R.contributed[otherKey] = bb;
    R.betLevel = bb;
    R.pot = sb + bb;
    persistBankrolls();

    setStatus("Dealing\u2026");
    updatePot();
    aiRankEl.textContent = "";
    playerRankEl.textContent = "";
    communityLabelEl.textContent = `${buttonIsPlayer ? "You" : "Opponent"} post small blind (${sb}) \u2014 ${buttonIsPlayer ? "Opponent" : "You"} post big blind (${bb})`;

    let delay = 100;
    const pTargets = holePositions(playerHandY());
    const aTargets = holePositions(aiHandY());
    for (let i = 0; i < 2; i++) {
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hole.player[i], pTargets[i], true);
      }, delay);
      delay += 100;
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hole.ai[i], aTargets[i], false);
      }, delay);
      delay += 100;
    }

    later(() => {
      communityLabelEl.textContent = "";
      startBettingRound();
    }, delay + 400);
  }

  function persistBankrolls() {
    State.setGameData(id, "bankrollPlayer", bankroll.player);
    State.setGameData(id, "bankrollAi", bankroll.ai);
  }

  function currentBetUnit() {
    return R.street === "turn" || R.street === "river" ? settings.bigBlind * 2 : settings.bigBlind;
  }

  // ---------------- betting rounds ----------------

  function firstActor() {
    if (R.street === "preflop") return buttonIsPlayer ? "player" : "ai";
    return buttonIsPlayer ? "ai" : "player";
  }

  function startBettingRound() {
    if (R.street !== "preflop") {
      R.betLevel = 0;
      R.contributed = { player: 0, ai: 0 };
    }
    R.raisesUsed = 0;
    R.actedAtLevel = new Set();

    if (bankroll.player === 0 || bankroll.ai === 0) {
      R.allIn = true;
      setStatus("All in \u2014 dealing remaining cards\u2026");
      return later(() => advanceAfterBettingRound(), 900);
    }

    setStatus(`${streetLabel()} \u2014 ${firstActor() === "player" ? "Your" : "Opponent's"} Action`);
    promptAction(firstActor());
  }

  function promptAction(who) {
    if (who === "player") showPlayerActions();
    else later(() => aiTurn(), 700);
  }

  function streetLabel() {
    return { preflop: "Preflop", flop: "Flop", turn: "Turn", river: "River" }[R.street] || "";
  }

  function toCallFor(who) {
    return R.betLevel - R.contributed[who];
  }

  function showPlayerActions() {
    const toCall = toCallFor("player");
    const canCheck = toCall === 0;
    const canRaise = R.raisesUsed < settings.maxRaises && bankroll.player > toCall;
    const unit = currentBetUnit();
    actionsEl.hidden = false;
    actionsEl.innerHTML = `
      ${canCheck ? '<button class="btn" data-act="check">Check</button>' : `<button class="btn" data-act="call">Call ${toCall}</button>`}
      ${canCheck ? `<button class="btn" data-act="bet">Bet ${unit}</button>` : canRaise ? `<button class="btn" data-act="raise">Raise ${unit}</button>` : ""}
      <button class="btn btn--ghost" data-act="fold">Fold</button>
    `;
    actionsEl.querySelectorAll("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        actionsEl.hidden = true;
        handleAction("player", btn.dataset.act);
      });
    });
  }

  function applyContribution(who, amount) {
    const amt = Math.min(amount, bankroll[who]);
    bankroll[who] -= amt;
    R.contributed[who] += amt;
    R.pot += amt;
    if (R.contributed[who] > R.betLevel) R.betLevel = R.contributed[who];
    persistBankrolls();
    updatePot();
    return amt;
  }

  // Single funnel for both the player's and the AI's actions. Tracks
  // who has acted at the *current* bet level (reset whenever the level
  // changes) so the street only ends once both players have had a
  // chance to respond to the latest bet — this is what correctly
  // implements the "big blind option" (if the small blind just calls
  // preflop, the big blind still gets to check or raise before the
  // street ends, even though bets are already matched).
  function handleAction(who, action) {
    const other = who === "player" ? "ai" : "player";
    const label = who === "player" ? "You" : "Opponent";

    if (action === "fold") {
      setStatus(`${label} folded.`);
      return later(() => endHandByFold(other), 400);
    }

    if (action === "check") {
      R.actedAtLevel.add(who);
      setStatus(`${label} checked.`);
      if (R.actedAtLevel.has(other) && toCallFor(other) === 0) {
        return later(() => advanceAfterBettingRound(), 600);
      }
      return later(() => promptAction(other), 600);
    }

    if (action === "call") {
      const amt = applyContribution(who, toCallFor(who));
      R.actedAtLevel.add(who);
      setStatus(`${label} called ${amt}.`);
      if (R.actedAtLevel.has(other)) {
        return later(() => advanceAfterBettingRound(), 600);
      }
      // Other player hasn't acted at this level yet (e.g. the big
      // blind option preflop) — they still get to check or raise.
      return later(() => promptAction(other), 600);
    }

    // bet or raise — the level just changed, so both players need to
    // act at the new level; only the raiser has done so so far.
    const newLevel = R.betLevel + currentBetUnit();
    const amt = applyContribution(who, newLevel - R.contributed[who]);
    R.raisesUsed++;
    R.actedAtLevel = new Set([who]);
    setStatus(`${label} ${action === "bet" ? "bet" : "raised"} ${amt}.`);
    later(() => promptAction(other), 600);
  }

  function aiTurn() {
    const strength =
      R.community.length === 0
        ? preflopStrength(R.hole.ai)
        : handStrength(bestHand([...R.hole.ai, ...R.community]));
    let decision = aiBettingDecision(strength, toCallFor("ai"), settings.aiDifficulty);
    if (decision === "raise" && R.raisesUsed >= settings.maxRaises) decision = "call";
    handleAction("ai", decision);
  }

  function advanceAfterBettingRound() {
    if (R.street === "preflop") dealCommunity(3, "flop");
    else if (R.street === "flop") dealCommunity(1, "turn");
    else if (R.street === "turn") dealCommunity(1, "river");
    else showdown();
  }

  // ---------------- community cards ----------------

  function dealCommunity(count, nextStreet) {
    R.street = nextStreet;
    setStatus(`Dealing the ${nextStreet}\u2026`);
    const dp = deckPos();
    const targets = communityPositions();
    const startIndex = R.community.length;

    let delay = 150;
    for (let i = 0; i < count; i++) {
      const card = R.deck.pop();
      R.community.push(card);
      const targetIndex = startIndex + i;
      later(() => {
        placeInstant(card, dp, false);
        void container.offsetWidth;
        Audio.sfx("deal");
        moveTo(card, targets[targetIndex], false);
        later(() => {
          Audio.sfx("flip");
          moveTo(card, targets[targetIndex], true);
        }, 260);
      }, delay);
      delay += 300;
    }

    later(() => startBettingRound(), delay + 300);
  }

  // ---------------- showdown / fold resolution ----------------

  function endHandByFold(winner) {
    R.street = "over";
    bankroll[winner] += R.pot;
    persistBankrolls();
    if (bankroll.player > State.getHighestScore(id)) State.recordScore(id, bankroll.player);

    showResult({
      headline: winner === "player" ? `You Won ${R.pot} Chips!` : `Opponent Won ${R.pot} Chips`,
      sub: winner === "player" ? "Opponent folded." : "You folded.",
    });
  }

  function showdown() {
    R.street = "over";
    R.revealAi = true;
    const aTargets = holePositions(aiHandY());
    R.hole.ai.forEach((c, i) => moveTo(c, aTargets[i], true));

    const playerHand = bestHand([...R.hole.player, ...R.community]);
    const aiHand = bestHand([...R.hole.ai, ...R.community]);
    playerRankEl.textContent = `You: ${playerHand.name}`;
    aiRankEl.textContent = `Opponent: ${aiHand.name}`;

    let winner;
    if (playerHand.category !== aiHand.category) {
      winner = playerHand.category > aiHand.category ? "player" : "ai";
    } else {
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
      buttonIsPlayer = !buttonIsPlayer;
      startHand();
    });
    container.appendChild(overlay);
  }

  window.addEventListener("resize", onResize);
  function onResize() {
    if (!R) return;
    positionChrome();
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
