// Classic Cards — games/crazy-eights.js
// Full end-to-end implementation: official rules by default, optional
// house rules, AI with three difficulty levels (skill only, never luck,
// never hidden information), physically-animated cards, and the round/
// game end screens.
//
// This file is the template the rest of the games will follow — see
// js/games/README.md for the contract every game module implements.

import { createDeck, shuffle, SUITS, SUIT_SYMBOL, RED_SUITS } from "../core/deck.js";
import { chance, pickWeighted } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "crazy-eights";
export const name = "Crazy Eights";

export const defaultSettings = {
  inputMethod: "tap", // "tap" | "drag"
  aiDifficulty: "medium", // "easy" | "medium" | "hard"
  drawRule: "untilPlayable", // "untilPlayable" | "oneAndPass"
  twosDrawTwo: false, // house rule, off = official rules
  queensSkip: false, // house rule, off = official rules
  targetScore: 100,
};

// ---------------------------------------------------------------
// Settings sheet (rendered inside the shared Game Settings modal)
// ---------------------------------------------------------------

export function renderSettings(settings) {
  const s = { ...defaultSettings, ...settings };
  return `
    <div class="settings-list">
      <div class="setting-row">
        <span class="setting-row__label">Input Method</span>
        <select class="btn btn--small" data-game-setting="inputMethod" data-game="${id}">
          <option value="tap" ${s.inputMethod === "tap" ? "selected" : ""}>Tap</option>
          <option value="drag" ${s.inputMethod === "drag" ? "selected" : ""}>Drag &amp; Drop</option>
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
        <span class="setting-row__label">Winning Score</span>
        <select class="btn btn--small" data-game-setting="targetScore" data-game="${id}">
          ${[50, 100, 150, 200].map((n) => `<option value="${n}" ${s.targetScore === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Draw Rule</span>
        <select class="btn btn--small" data-game-setting="drawRule" data-game="${id}">
          <option value="untilPlayable" ${s.drawRule === "untilPlayable" ? "selected" : ""}>Draw Until Playable (Official)</option>
          <option value="oneAndPass" ${s.drawRule === "oneAndPass" ? "selected" : ""}>Draw One, Then Pass</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: 2s Force Draw Two</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="twosDrawTwo" data-game="${id}" ${s.twosDrawTwo ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: Queens Skip</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="queensSkip" data-game="${id}" ${s.queensSkip ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. Everything below "Draw Rule" is optional house rules.</p>
  `;
}

// ---------------------------------------------------------------
// Card scoring (standard Crazy Eights values)
// ---------------------------------------------------------------

function cardValue(card) {
  if (card.rank === "8") return 50;
  if (card.rank === "A") return 1;
  if (["J", "Q", "K"].includes(card.rank)) return 10;
  return parseInt(card.rank, 10);
}

function handValue(hand) {
  return hand.reduce((sum, c) => sum + cardValue(c), 0);
}

function isLegal(card, currentSuit, matchRank) {
  return card.rank === "8" || card.suit === currentSuit || card.rank === matchRank;
}

// ---------------------------------------------------------------
// AI strategy — sees only its own hand + public discard/stock info.
// Never touches the opponent's hand or the hidden stock order.
// ---------------------------------------------------------------

function aiChooseCard(hand, currentSuit, matchRank, difficulty) {
  const legal = hand.filter((c) => isLegal(c, currentSuit, matchRank));
  if (legal.length === 0) return null;

  const nonWild = legal.filter((c) => c.rank !== "8");
  const wilds = legal.filter((c) => c.rank === "8");

  if (difficulty === "easy") {
    // Beginner-like: plays the first workable card it notices, no lookahead.
    const pool = nonWild.length > 0 && chance(0.7) ? nonWild : legal;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  if (difficulty === "medium") {
    // Saves wild cards when it has another option; otherwise plays them.
    if (nonWild.length > 0) {
      return nonWild[Math.floor(Math.random() * nonWild.length)];
    }
    return wilds[Math.floor(Math.random() * wilds.length)];
  }

  // Hard: dumps its highest point-value card first to limit loss if it
  // doesn't go out, holds 8s in reserve unless forced — but still varies
  // its play so it's not a predictable solved line.
  const candidates = nonWild.length > 0 ? nonWild : wilds;
  const weighted = candidates.map((c) => ({
    move: c,
    weight: cardValue(c) + 1, // higher value cards weighted more likely
  }));
  // Occasionally (15%) plays a looser move instead of the "optimal" one,
  // so Hard AI doesn't feel like it's running the exact same script.
  if (chance(0.15) && candidates.length > 1) {
    return candidates[Math.floor(Math.random() * candidates.length)];
  }
  return pickWeighted(weighted);
}

function aiChooseSuit(handAfterPlay, difficulty) {
  const counts = { spades: 0, hearts: 0, clubs: 0, diamonds: 0 };
  for (const c of handAfterPlay) counts[c.suit]++;

  if (difficulty === "easy" && chance(0.4)) {
    return SUITS[Math.floor(Math.random() * SUITS.length)];
  }
  // Medium/Hard (and Easy the other 60% of the time): declare whichever
  // suit it's holding the most of, to maximize its own future plays.
  let best = SUITS[0];
  for (const s of SUITS) if (counts[s] > counts[best]) best = s;
  return best;
}

// ---------------------------------------------------------------
// Mount — owns all DOM, animation, and game-loop state for one
// mounted instance of the game screen.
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
  let inputLocked = false;
  let session = { player: 0, ai: 0 };
  let R = null; // current round state
  const cardEls = new Map(); // uid -> element

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }

  function handPositions(count, zoneTop) {
    const { width } = rect();
    const cardW = 64;
    const spacing = Math.min(34, Math.max(16, (width * 0.82) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + cardW;
    const startX = width / 2 - totalW / 2;
    const positions = [];
    for (let i = 0; i < count; i++) {
      const x = startX + spacing * i;
      const rot = count > 1 ? (i - (count - 1) / 2) * 2.5 : 0;
      positions.push({ x, y: zoneTop, rot });
    }
    return positions;
  }

  function discardPos() {
    const { width, height } = rect();
    return { x: width * 0.36 - 32, y: height * 0.44 - 45, rot: 0 };
  }

  function stockPos() {
    const { width, height } = rect();
    return { x: width * 0.64 - 32, y: height * 0.44 - 45, rot: 0 };
  }

  function aiHandTop() {
    return rect().height * 0.1;
  }

  function playerHandTop() {
    return rect().height * 0.76;
  }

  // ---------------- card DOM ----------------

  function buildCardEl(card) {
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.uid = card.uid;
    const colorClass = card.color === "red" ? "card__face--red" : "card__face--black";
    el.innerHTML = `
      <div class="card__inner">
        <div class="card__back"><img src="assets/icons/logo.svg" alt=""></div>
        <div class="card__face ${colorClass}">
          <div class="card__suit-corner">${card.rank}<br>${SUIT_SYMBOL[card.suit]}</div>
          <div class="card__suit-center">${SUIT_SYMBOL[card.suit]}</div>
          <div class="card__suit-corner card__corner--bottom">${card.rank}<br>${SUIT_SYMBOL[card.suit]}</div>
        </div>
      </div>
    `;
    container.appendChild(el);
    cardEls.set(card.uid, el);
    return el;
  }

  function placeCardInstant(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transition = "none";
    el.style.transform = `translate(${pos.x}px, ${pos.y}px) rotate(${pos.rot || 0}deg)`;
    el.classList.toggle("card--flipped", !!faceUp);
    // force reflow so the next change re-enables transitions
    void el.offsetWidth;
    el.style.transition = "";
    return el;
  }

  function moveCardTo(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transform = `translate(${pos.x}px, ${pos.y}px) rotate(${pos.rot || 0}deg)`;
    if (faceUp !== undefined) el.classList.toggle("card--flipped", faceUp);
    return el;
  }

  function removeCardEl(card) {
    const el = cardEls.get(card.uid);
    if (el) {
      el.remove();
      cardEls.delete(card.uid);
    }
  }

  // ---------------- status / badges ----------------

  let statusEl, suitBadgeEl, stockLabelEl, discardLabelEl, drawHintEl;

  function buildChrome() {
    statusEl = document.createElement("div");
    statusEl.className = "table-status";
    container.appendChild(statusEl);

    suitBadgeEl = document.createElement("div");
    suitBadgeEl.className = "suit-badge";
    container.appendChild(suitBadgeEl);

    stockLabelEl = document.createElement("div");
    stockLabelEl.className = "pile-label";
    container.appendChild(stockLabelEl);

    discardLabelEl = document.createElement("div");
    discardLabelEl.className = "pile-label";
    discardLabelEl.textContent = "Discard";
    container.appendChild(discardLabelEl);

    drawHintEl = document.createElement("div");
    drawHintEl.className = "draw-hint";
    container.appendChild(drawHintEl);

    positionChrome();
  }

  function positionChrome() {
    const dp = discardPos();
    const sp = stockPos();
    discardLabelEl.style.left = `${dp.x}px`;
    discardLabelEl.style.top = `${dp.y + 96}px`;
    stockLabelEl.style.left = `${sp.x}px`;
    stockLabelEl.style.top = `${sp.y + 96}px`;
    suitBadgeEl.style.left = `${dp.x + 46}px`;
    suitBadgeEl.style.top = `${dp.y - 14}px`;
    drawHintEl.style.left = "50%";
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  function updateSuitBadge() {
    const symbol = SUIT_SYMBOL[R.currentSuit];
    suitBadgeEl.textContent = symbol;
    suitBadgeEl.className = "suit-badge " + (RED_SUITS.has(R.currentSuit) ? "suit-badge--red" : "suit-badge--black");
  }

  function updateStockLabel() {
    stockLabelEl.textContent = `Stock: ${R.stock.length}`;
  }

  // ---------------- round setup ----------------

  function newRoundState() {
    let deck = shuffle(createDeck());
    const playerHand = deck.splice(0, 7);
    const aiHand = deck.splice(0, 7);

    // Starter card can't be an 8 (reshuffle it back in and try again).
    let starter = deck.shift();
    while (starter.rank === "8") {
      deck.push(starter);
      deck = shuffle(deck);
      starter = deck.shift();
    }

    return {
      stock: deck,
      discard: [starter],
      hands: { player: playerHand, ai: aiHand },
      currentSuit: starter.suit,
      matchRank: starter.rank,
      turn: "player",
      pendingSuitChoice: false,
      consecutivePasses: 0,
      over: false,
    };
  }

  function dealAndStart() {
    inputLocked = true;
    // Clear any leftover card nodes from a previous round.
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();

    R = newRoundState();

    // Everyone's cards visually start stacked at the stock position
    // (the shuffled deck sitting on the table) and get dealt outward.
    const sp = stockPos();
    for (const c of [...R.hands.player, ...R.hands.ai, ...R.stock, R.discard[0]]) {
      placeCardInstant(c, sp, false);
    }

    buildChrome();
    setStatus("Dealing\u2026");

    const playerTargets = handPositions(R.hands.player.length, playerHandTop());
    const aiTargets = handPositions(R.hands.ai.length, aiHandTop());

    let delay = 120;
    const step = 90;
    for (let i = 0; i < 7; i++) {
      later(() => {
        Audio.sfx("deal");
        moveCardTo(R.hands.player[i], playerTargets[i], true);
      }, delay);
      delay += step;
      later(() => {
        Audio.sfx("deal");
        moveCardTo(R.hands.ai[i], aiTargets[i], false);
      }, delay);
      delay += step;
    }

    later(() => {
      Audio.sfx("flip");
      moveCardTo(R.discard[0], discardPos(), true);
    }, delay + 100);

    later(() => {
      updateSuitBadge();
      updateStockLabel();
      renderStockStack();
      inputLocked = false;
      beginTurn();
    }, delay + 500);
  }

  function renderStockStack() {
    // Lightweight visual: fan a couple of face-down cards at the stock
    // spot so it reads as a pile without rendering all 20+ cards.
    const sp = stockPos();
    const visibleCount = Math.min(R.stock.length, 3);
    for (let i = 0; i < visibleCount; i++) {
      const card = R.stock[R.stock.length - 1 - i];
      if (!card) continue;
      placeCardInstant(card, { x: sp.x - i, y: sp.y - i, rot: 0 }, false);
    }
  }

  // ---------------- turn flow ----------------

  function beginTurn() {
    if (destroyed || R.over) return;
    updateStockLabel();
    renderStockStack();

    const hand = R.hands[R.turn];
    const legal = hand.filter((c) => isLegal(c, R.currentSuit, R.matchRank));

    if (R.turn === "player") {
      setStatus("Your Turn");
      drawHintEl.textContent = legal.length === 0 ? "No legal card \u2014 tap the stock pile to draw" : "";
      highlightLegalCards(legal);
    } else {
      setStatus("Opponent is thinking\u2026");
      drawHintEl.textContent = "";
      clearHighlights();
      later(() => aiTakeTurn(), 700 + Math.random() * 500);
    }
  }

  function highlightLegalCards(legal) {
    const legalUids = new Set(legal.map((c) => c.uid));
    for (const c of R.hands.player) {
      const el = cardEls.get(c.uid);
      if (!el) continue;
      el.style.opacity = legalUids.has(c.uid) ? "1" : "0.55";
      el.style.cursor = legalUids.has(c.uid) ? "pointer" : "default";
    }
  }

  function clearHighlights() {
    for (const c of R.hands.player) {
      const el = cardEls.get(c.uid);
      if (el) el.style.opacity = "1";
    }
  }

  function switchTurn(skipOpponent) {
    R.consecutivePasses = 0;
    if (!skipOpponent) {
      R.turn = R.turn === "player" ? "ai" : "player";
    }
    beginTurn();
  }

  // ---------------- playing a card ----------------

  function playCard(who, card, chosenSuit) {
    const hand = R.hands[who];
    hand.splice(hand.indexOf(card), 1);
    R.discard.push(card);
    R.matchRank = card.rank;
    R.currentSuit = card.rank === "8" ? chosenSuit : card.suit;

    Audio.sfx("flip");
    moveCardTo(card, discardPos(), true);
    // Keep the discard pile visually to just the current top card.
    for (const prev of R.discard.slice(0, -1)) removeCardEl(prev);

    updateSuitBadge();
    relayoutHand(who);

    if (hand.length === 0) {
      later(() => endRound(who), 500);
      return;
    }

    const triggersTwo = card.rank === "2" && settings.twosDrawTwo;
    const triggersQueen = card.rank === "Q" && settings.queensSkip;

    if (triggersTwo) {
      const opponent = who === "player" ? "ai" : "player";
      setStatus(opponent === "player" ? "You draw two\u2026" : "Opponent draws two\u2026");
      later(() => {
        drawCards(opponent, 2);
        relayoutHand(opponent);
        later(() => switchTurn(true), 400);
      }, 500);
      return;
    }

    if (triggersQueen) {
      later(() => switchTurn(true), 400);
      return;
    }

    later(() => switchTurn(false), 400);
  }

  function relayoutHand(who) {
    const positions = handPositions(R.hands[who].length, who === "player" ? playerHandTop() : aiHandTop());
    R.hands[who].forEach((c, i) => moveCardTo(c, positions[i]));
  }

  // ---------------- drawing ----------------

  function reshuffleIfNeeded() {
    if (R.stock.length > 0) return;
    if (R.discard.length <= 1) return; // nothing to reshuffle from
    const top = R.discard.pop();
    R.stock = shuffle(R.discard);
    R.discard = [top];
  }

  function drawCards(who, count) {
    for (let i = 0; i < count; i++) {
      reshuffleIfNeeded();
      if (R.stock.length === 0) break;
      const card = R.stock.pop();
      R.hands[who].push(card);
      Audio.sfx("shuffle");
      const targetTop = who === "player" ? playerHandTop() : aiHandTop();
      const positions = handPositions(R.hands[who].length, targetTop);
      moveCardTo(card, stockPos(), who === "player");
      later(() => moveCardTo(card, positions[positions.length - 1], who === "player"), 30);
      relayoutHand(who);
    }
    updateStockLabel();
  }

  function playerDrawStep() {
    if (inputLocked || R.turn !== "player" || R.pendingSuitChoice) return;
    const legalNow = R.hands.player.filter((c) => isLegal(c, R.currentSuit, R.matchRank));
    if (legalNow.length > 0) return; // must play if able

    inputLocked = true;

    if (settings.drawRule === "oneAndPass") {
      reshuffleIfNeeded();
      if (R.stock.length === 0) {
        inputLocked = false;
        return switchTurn(false);
      }
      const before = R.hands.player.length;
      drawCards("player", 1);
      later(() => {
        const drawn = R.hands.player[before];
        const playable = isLegal(drawn, R.currentSuit, R.matchRank);
        inputLocked = false;
        if (playable) {
          setStatus("You drew a playable card");
          highlightLegalCards([drawn]);
          drawHintEl.textContent = "Tap it to play, or it passes next turn";
        } else {
          switchTurn(false);
        }
      }, 350);
      return;
    }

    // Official: draw until playable or stock exhausted.
    const attempt = () => {
      reshuffleIfNeeded();
      if (R.stock.length === 0) {
        inputLocked = false;
        R.consecutivePasses++;
        if (R.consecutivePasses >= 2) return resolveDeadlock();
        return switchTurn(false);
      }
      const before = R.hands.player.length;
      drawCards("player", 1);
      later(() => {
        const drawn = R.hands.player[before];
        if (isLegal(drawn, R.currentSuit, R.matchRank)) {
          inputLocked = false;
          setStatus("You drew a playable card \u2014 tap it to play");
          highlightLegalCards([drawn]);
        } else {
          attempt();
        }
      }, 320);
    };
    attempt();
  }

  function resolveDeadlock() {
    const pv = handValue(R.hands.player);
    const av = handValue(R.hands.ai);
    if (pv === av) {
      later(() => dealAndStart(), 600); // true tie: reshuffle and redeal the round
      return;
    }
    endRound(pv < av ? "player" : "ai", true);
  }

  // ---------------- AI turn ----------------

  function aiTakeTurn() {
    if (destroyed || R.over) return;
    const hand = R.hands.ai;
    const choice = aiChooseCard(hand, R.currentSuit, R.matchRank, settings.aiDifficulty);

    if (!choice) {
      // AI must draw, following the same rule the player follows.
      if (settings.drawRule === "oneAndPass") {
        reshuffleIfNeeded();
        if (R.stock.length === 0) return switchTurn(false);
        const before = hand.length;
        drawCards("ai", 1);
        later(() => {
          const drawn = hand[before];
          if (isLegal(drawn, R.currentSuit, R.matchRank) && chance(0.9)) {
            later(() => resolveAiPlay(drawn), 400);
          } else {
            switchTurn(false);
          }
        }, 350);
        return;
      }
      const attempt = () => {
        reshuffleIfNeeded();
        if (R.stock.length === 0) {
          R.consecutivePasses++;
          if (R.consecutivePasses >= 2) return resolveDeadlock();
          return switchTurn(false);
        }
        const before = hand.length;
        drawCards("ai", 1);
        later(() => {
          const drawn = hand[before];
          if (isLegal(drawn, R.currentSuit, R.matchRank)) {
            later(() => resolveAiPlay(drawn), 400);
          } else {
            attempt();
          }
        }, 320);
      };
      attempt();
      return;
    }

    resolveAiPlay(choice);
  }

  function resolveAiPlay(card) {
    const suit = card.rank === "8" ? aiChooseSuit(R.hands.ai.filter((c) => c.uid !== card.uid), settings.aiDifficulty) : undefined;
    playCard("ai", card, suit);
  }

  // ---------------- player input ----------------

  function onCardActivate(uid) {
    if (inputLocked || R.turn !== "player" || R.pendingSuitChoice) return;
    const card = R.hands.player.find((c) => c.uid === Number(uid));
    if (!card) return;
    if (!isLegal(card, R.currentSuit, R.matchRank)) return;

    if (card.rank === "8") {
      openSuitPicker(card);
      return;
    }
    playCard("player", card);
  }

  function openSuitPicker(card) {
    R.pendingSuitChoice = true;
    const panel = document.createElement("div");
    panel.className = "suit-picker";
    panel.innerHTML = `
      <div class="suit-picker__panel">
        <p class="suit-picker__title">Choose the next suit</p>
        <div class="suit-picker__grid">
          ${SUITS.map(
            (s) => `<button class="suit-picker__btn ${RED_SUITS.has(s) ? "suit-picker__btn--red" : "suit-picker__btn--black"}" data-suit="${s}">${SUIT_SYMBOL[s]}</button>`
          ).join("")}
        </div>
      </div>
    `;
    panel.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-suit]");
      if (!btn) return;
      panel.remove();
      R.pendingSuitChoice = false;
      playCard("player", card, btn.dataset.suit);
    });
    container.appendChild(panel);
  }

  function isNearStock(e) {
    const sp = stockPos();
    const r = rect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return x > sp.x - 20 && x < sp.x + 84 && y > sp.y - 20 && y < sp.y + 110;
  }

  container.addEventListener("click", (e) => {
    if (!R || R.over) return;

    const cardEl = e.target.closest(".card");
    if (cardEl && settings.inputMethod === "tap" && R.hands.player.some((c) => String(c.uid) === cardEl.dataset.uid)) {
      onCardActivate(cardEl.dataset.uid);
      return;
    }
    if (isNearStock(e) && R.turn === "player") {
      playerDrawStep();
    }
  });

  // Drag & drop input method
  let dragState = null;
  container.addEventListener("pointerdown", (e) => {
    if (settings.inputMethod !== "drag" || !R || R.over) return;
    const cardEl = e.target.closest(".card");
    if (!cardEl || inputLocked || R.turn !== "player" || R.pendingSuitChoice) return;
    const uid = Number(cardEl.dataset.uid);
    const card = R.hands.player.find((c) => c.uid === uid);
    if (!card || !isLegal(card, R.currentSuit, R.matchRank)) return;
    dragState = { card, el: cardEl, startX: e.clientX, startY: e.clientY };
    cardEl.setPointerCapture(e.pointerId);
    cardEl.style.transition = "none";
  });
  container.addEventListener("pointermove", (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    const base = dragState.el.style.transform.split(" translate(")[0];
    dragState.el.style.transform = `${base} translate(${dx}px, ${dy}px)`;
  });
  container.addEventListener("pointerup", () => {
    if (!dragState) return;
    dragState.el.style.transition = "";
    const dragged = dragState.card;
    const dy = parseFloat(dragState.el.style.transform.match(/translate\([^,]+,\s*([-\d.]+)px\)$/)?.[1] || "0");
    dragState = null;
    if (dy < -50) {
      onCardActivate(dragged.uid);
    } else {
      relayoutHand("player"); // snap back
    }
  });

  window.addEventListener("resize", onResize);
  function onResize() {
    if (!R) return;
    positionChrome();
    relayoutHand("player");
    relayoutHand("ai");
    if (R.discard.length) moveCardTo(R.discard[R.discard.length - 1], discardPos(), true);
    renderStockStack();
  }

  // ---------------- round / game end ----------------

  function endRound(winner, byDeadlock = false) {
    R.over = true;
    clearHighlights();
    const loser = winner === "player" ? "ai" : "player";
    const points = byDeadlock
      ? Math.abs(handValue(R.hands.player) - handValue(R.hands.ai))
      : handValue(R.hands[loser]);

    session[winner] += points;

    const gameOver = session.player >= settings.targetScore || session.ai >= settings.targetScore;
    const tied = session.player === session.ai;

    if (gameOver && !tied) {
      const playerWonGame = session.player > session.ai;
      State.recordScore(id, session.player);
      showEndOverlay({
        headline: playerWonGame ? "You Won!" : "Opponent Won",
        rows: [
          [`Final Score:`, `${session.player} Points`],
          [`Opponent Score:`, `${session.ai} Points`],
        ],
        highest: State.getHighestScore(id),
        primaryLabel: "Play Again",
        primaryAction: () => {
          session = { player: 0, ai: 0 };
          dealAndStart();
        },
      });
      return;
    }

    const playerWonRound = winner === "player";
    showEndOverlay({
      headline: playerWonRound ? `You Won ${points} Points!` : `Opponent Won ${points} Points`,
      rows: [
        [`Current Score:`, `${session.player} Points`],
        [`Opponent Score:`, `${session.ai} Points`],
      ],
      highest: Math.max(State.getHighestScore(id), session.player),
      primaryLabel: "Continue",
      primaryAction: () => dealAndStart(),
    });
  }

  function showEndOverlay({ headline, rows, highest, primaryLabel, primaryAction }) {
    Audio.sfx(headline.startsWith("You Won") ? "win" : "lose");
    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">${headline}</h2>
        <div class="end-card__stats">
          ${rows.map(([l, v]) => `<div>${l} ${v}</div>`).join("")}
          <div class="divider"></div>
          <div class="highlight">Highest Score: ${highest} Points</div>
        </div>
        <div class="end-card__actions">
          <button class="btn" data-ce="primary">${primaryLabel}</button>
          <button class="btn btn--ghost" data-action="nav" data-screen="main-menu" data-mode="${mode}">Return To Menu</button>
        </div>
      </div>
    `;
    overlay.querySelector('[data-ce="primary"]').addEventListener("click", () => {
      overlay.remove();
      primaryAction();
    });
    container.appendChild(overlay);
  }

  // ---------------- boot ----------------

  dealAndStart();

  return {
    unmount() {
      destroyed = true;
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("resize", onResize);
    },
  };
}
