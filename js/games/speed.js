// Classic Cards — games/speed.js
// Speed is fundamentally different from every other game so far: there
// are no turns. Both the player and the AI can play at any moment, as
// fast as they're able, onto either of two shared center piles. A
// single central game loop (not a turn-based state machine) drives
// everything: it re-checks legality continuously, lets the AI act on
// its own reaction-time clock, and detects the "frozen" deadlock state
// that Speed uses instead of a draw pile players take turns from.
//
// This is a widely-played variant of Speed (there's no single official
// tournament rulebook the way Blackjack or Baccarat has one) — see
// renderSettings() below for exactly which mechanics are configurable.

import { createDeck, shuffle, RANK_VALUE, SUIT_SYMBOL } from "../core/deck.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "speed";
export const name = "Speed";

export const defaultSettings = {
  inputMethod: "tap", // "tap" | "drag"
  aiDifficulty: "medium", // "easy" | "medium" | "hard" — controls AI reaction time
  aceWraps: true, // King-Ace-2 adjacency; official-style default
  targetScore: 100,
};

// ---------------------------------------------------------------
// Settings sheet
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
        <span class="setting-row__label">King-Ace Wrap (Official)</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="aceWraps" data-game="${id}" ${s.aceWraps ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Both players play at once onto either center pile — no turns. A card may land on a pile if it's one rank above or below the pile's top card (King and Ace are adjacent by default — turn this off to play Ace as low only). If neither side can play, each player flips a fresh card from their own stock to break the freeze. First to empty both hand and stock wins the round.</p>
  `;
}

// ---------------------------------------------------------------
// Pure adjacency rule (unit-tested independently of the DOM)
// ---------------------------------------------------------------

function isAdjacent(rankA, rankB, wrap) {
  const a = RANK_VALUE[rankA];
  const b = RANK_VALUE[rankB];
  const diff = Math.abs(a - b);
  if (diff === 1) return true;
  if (wrap && ((a === 1 && b === 13) || (a === 13 && b === 1))) return true;
  return false;
}

const REACTION_MS = {
  easy: [900, 1500],
  medium: [500, 950],
  hard: [200, 450],
};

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
  let loopInterval = null;
  let session = { player: 0, ai: 0 };
  let R = null;
  let aiNextMoveAt = 0;
  let stuckTicks = 0;
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, dealBtnHost;

  function buildChrome() {
    container.innerHTML = `<div class="table-status" data-el="status"></div>`;
    statusEl = container.querySelector('[data-el="status"]');
  }

  function setStatus(text) {
    if (statusEl) statusEl.textContent = text;
  }

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }

  function handPositions(count, y) {
    const { width } = rect();
    const cardW = 64;
    const spacing = Math.min(34, Math.max(16, (width * 0.7) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + cardW;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y }));
  }

  function pilePos(which) {
    const { width, height } = rect();
    const midY = height * 0.46 - 45;
    return which === "left" ? { x: width / 2 - 74, y: midY } : { x: width / 2 + 10, y: midY };
  }

  function stockPos(who) {
    const { width, height } = rect();
    const y = who === "player" ? height * 0.76 : height * 0.1;
    return { x: width - 60, y };
  }

  function playerHandY() {
    return rect().height * 0.76;
  }
  function aiHandY() {
    return rect().height * 0.1;
  }

  // ---------------- card DOM ----------------

  function buildCardEl(card) {
    const el = document.createElement("div");
    el.className = "card";
    el.dataset.uid = card.uid;
    const colorClass = card.color === "red" ? "card__face--red" : "card__face--black";
    const symbol = SUIT_SYMBOL[card.suit];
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

  // ---------------- round setup ----------------

  function newRoundState() {
    const deck = shuffle(createDeck());
    const playerCards = deck.slice(0, 26);
    const aiCards = deck.slice(26);

    const playerHand = playerCards.slice(0, 5);
    const playerStock = playerCards.slice(5);
    const aiHand = aiCards.slice(0, 5);
    const aiStock = aiCards.slice(5);

    const leftStarter = playerStock.pop();
    const rightStarter = aiStock.pop();

    return {
      hands: { player: playerHand, ai: aiHand },
      stocks: { player: playerStock, ai: aiStock },
      piles: { left: [leftStarter], right: [rightStarter] },
      over: false,
    };
  }

  function dealAndStart() {
    R = newRoundState();
    stuckTicks = 0;
    aiNextMoveAt = 0;

    for (const el of cardEls.values()) el.remove();
    cardEls.clear();

    // Stock cards aren't part of the "dealt from center" visual — they sit
    // in their own corner pile from frame one, no flashy reveal needed.
    const sp = stockPos("player");
    R.stocks.player.slice(-3).forEach((c, i) => placeInstant(c, { x: sp.x - i, y: sp.y - i }, false));
    const sa = stockPos("ai");
    R.stocks.ai.slice(-3).forEach((c, i) => placeInstant(c, { x: sa.x - i, y: sa.y - i }, false));
    for (const c of R.stocks.player.slice(0, -3)) placeInstant(c, sp, false);
    for (const c of R.stocks.ai.slice(0, -3)) placeInstant(c, sa, false);

    const dealtCards = [...R.hands.player, ...R.hands.ai, ...R.piles.left, ...R.piles.right];
    const centerish = { x: rect().width / 2 - 32, y: rect().height / 2 - 45 };
    for (const c of dealtCards) placeInstant(c, centerish, false);

    setStatus("Dealing\u2026");

    let delay = 100;
    const step = 70;
    const playerTargets = handPositions(5, playerHandY());
    const aiTargets = handPositions(5, aiHandY());

    for (let i = 0; i < 5; i++) {
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.player[i], playerTargets[i], true);
      }, delay);
      delay += step;
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.ai[i], aiTargets[i], false);
      }, delay);
      delay += step;
    }

    later(() => {
      Audio.sfx("deal");
      moveTo(R.piles.left[0], pilePos("left"), true);
    }, delay + 100);
    later(() => {
      Audio.sfx("deal");
      moveTo(R.piles.right[0], pilePos("right"), true);
    }, delay + 250);

    later(() => {
      setStatus("Go!");
      startLoop();
    }, delay + 600);
  }

  // ---------------- legality / highlighting ----------------

  function legalPilesFor(card) {
    const piles = [];
    if (R.piles.left.length && isAdjacent(card.rank, R.piles.left[R.piles.left.length - 1].rank, settings.aceWraps)) piles.push("left");
    if (R.piles.right.length && isAdjacent(card.rank, R.piles.right[R.piles.right.length - 1].rank, settings.aceWraps)) piles.push("right");
    return piles;
  }

  function refreshHighlights() {
    for (const c of R.hands.player) {
      const el = cardEls.get(c.uid);
      if (!el) continue;
      const legal = legalPilesFor(c).length > 0;
      el.style.opacity = legal ? "1" : "0.55";
      el.style.cursor = legal ? "pointer" : "default";
    }
  }

  // ---------------- playing a card ----------------

  function playCard(who, card, pileSide) {
    // Re-validate at execution time — the pile may have changed since
    // this play was requested (that's the only "race condition" that
    // can happen in a single-threaded event loop, and this is where it
    // gets resolved).
    if (!legalPilesFor(card).includes(pileSide)) return false;

    const hand = R.hands[who];
    const idx = hand.indexOf(card);
    if (idx === -1) return false;
    hand.splice(idx, 1);
    R.piles[pileSide].push(card);

    Audio.sfx("flip");
    moveTo(card, pilePos(pileSide), true);
    const prevTop = R.piles[pileSide][R.piles[pileSide].length - 2];
    if (prevTop) removeCardEl(prevTop);

    // Refill hand from own stock.
    const stock = R.stocks[who];
    if (stock.length > 0) {
      const fresh = stock.pop();
      hand.push(fresh);
      const sp = stockPos(who);
      placeInstant(fresh, sp, who === "player");
      const targets = handPositions(hand.length, who === "player" ? playerHandY() : aiHandY());
      later(() => moveTo(fresh, targets[targets.length - 1], who === "player"), 30);
    }

    relayoutHand(who);
    stuckTicks = 0;
    checkWin();
    if (who === "player") refreshHighlights();
    return true;
  }

  function relayoutHand(who) {
    const targets = handPositions(R.hands[who].length, who === "player" ? playerHandY() : aiHandY());
    R.hands[who].forEach((c, i) => moveTo(c, targets[i]));
  }

  // ---------------- freeze / deadlock ----------------

  function anyoneHasMove() {
    const playerMove = R.hands.player.some((c) => legalPilesFor(c).length > 0);
    const aiMove = R.hands.ai.some((c) => legalPilesFor(c).length > 0);
    return playerMove || aiMove;
  }

  function breakFreeze() {
    let brokeAny = false;
    if (R.stocks.player.length > 0) {
      const prev = R.piles.left[R.piles.left.length - 1];
      const card = R.stocks.player.pop();
      R.piles.left.push(card);
      placeInstant(card, stockPos("player"), true);
      moveTo(card, pilePos("left"), true);
      if (prev) removeCardEl(prev);
      brokeAny = true;
    }
    if (R.stocks.ai.length > 0) {
      const prev = R.piles.right[R.piles.right.length - 1];
      const card = R.stocks.ai.pop();
      R.piles.right.push(card);
      placeInstant(card, stockPos("ai"), false);
      moveTo(card, pilePos("right"), true);
      if (prev) removeCardEl(prev);
      brokeAny = true;
    }
    if (brokeAny) {
      Audio.sfx("shuffle");
      setStatus("Frozen \u2014 new cards flipped!");
      later(() => setStatus("Go!"), 700);
    }
    stuckTicks = 0;
    refreshHighlights();
    return brokeAny;
  }

  // ---------------- AI ----------------

  function aiTick() {
    const legalCards = R.hands.ai.filter((c) => legalPilesFor(c).length > 0);
    if (legalCards.length === 0) return;
    if (Date.now() < aiNextMoveAt) return;

    const card = legalCards[Math.floor(Math.random() * legalCards.length)];
    const piles = legalPilesFor(card);
    const pile = piles.length > 1 && chance(0.5) ? piles[1] : piles[0];
    playCard("ai", card, pile);

    const [min, max] = REACTION_MS[settings.aiDifficulty] || REACTION_MS.medium;
    aiNextMoveAt = Date.now() + min + Math.random() * (max - min);
  }

  // ---------------- game loop ----------------

  function startLoop() {
    refreshHighlights();
    loopInterval = setInterval(() => {
      if (destroyed || !R || R.over) return;
      aiTick();
      if (!anyoneHasMove()) {
        stuckTicks++;
        if (stuckTicks >= 2) breakFreeze();
      } else {
        stuckTicks = 0;
      }
    }, 200);
  }

  function stopLoop() {
    if (loopInterval) {
      clearInterval(loopInterval);
      loopInterval = null;
    }
  }

  // ---------------- player input ----------------

  function onCardTap(uid) {
    if (!R || R.over) return;
    const card = R.hands.player.find((c) => c.uid === uid);
    if (!card) return;
    const piles = legalPilesFor(card);
    if (piles.length === 0) return;
    playCard("player", card, piles[0]);
  }

  container.addEventListener("click", (e) => {
    if (settings.inputMethod !== "tap") return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    if (!R.hands.player.some((c) => String(c.uid) === cardEl.dataset.uid)) return;
    onCardTap(Number(cardEl.dataset.uid));
  });

  // Drag & drop input
  let dragState = null;
  container.addEventListener("pointerdown", (e) => {
    if (settings.inputMethod !== "drag" || !R || R.over) return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const uid = Number(cardEl.dataset.uid);
    const card = R.hands.player.find((c) => c.uid === uid);
    if (!card || legalPilesFor(card).length === 0) return;
    dragState = { card, el: cardEl, startX: e.clientX, startY: e.clientY };
    cardEl.setPointerCapture(e.pointerId);
    cardEl.style.transition = "none";
    cardEl.style.zIndex = "50";
  });
  container.addEventListener("pointermove", (e) => {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    const base = dragState.el.style.transform.split(" translate(")[0];
    dragState.el.style.transform = `${base} translate(${dx}px, ${dy}px)`;
  });
  container.addEventListener("pointerup", (e) => {
    if (!dragState) return;
    const { card, el } = dragState;
    dragState = null;
    el.style.transition = "";
    el.style.zIndex = "";

    const r = rect();
    const x = e.clientX - r.left;
    const leftPos = pilePos("left");
    const rightPos = pilePos("right");
    const overLeft = x < r.width / 2;
    const targetPile = overLeft ? "left" : "right";

    const legal = legalPilesFor(card);
    if (legal.includes(targetPile)) {
      playCard("player", card, targetPile);
    } else {
      relayoutHand("player");
    }
  });

  window.addEventListener("resize", onResize);
  function onResize() {
    if (!R) return;
    relayoutHand("player");
    relayoutHand("ai");
    if (R.piles.left.length) moveTo(R.piles.left[R.piles.left.length - 1], pilePos("left"), true);
    if (R.piles.right.length) moveTo(R.piles.right[R.piles.right.length - 1], pilePos("right"), true);
  }

  // ---------------- round / game end ----------------

  function checkWin() {
    const playerEmpty = R.hands.player.length === 0 && R.stocks.player.length === 0;
    const aiEmpty = R.hands.ai.length === 0 && R.stocks.ai.length === 0;
    if (!playerEmpty && !aiEmpty) return;

    R.over = true;
    stopLoop();
    const winner = playerEmpty ? "player" : "ai";
    const loser = winner === "player" ? "ai" : "player";
    const points = R.hands[loser].length + R.stocks[loser].length;
    session[winner] += points;

    const gameOver = session.player >= settings.targetScore || session.ai >= settings.targetScore;
    const tied = session.player === session.ai;

    later(() => {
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
    }, 500);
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

  buildChrome();
  dealAndStart();

  return {
    unmount() {
      destroyed = true;
      stopLoop();
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("resize", onResize);
    },
  };
}
