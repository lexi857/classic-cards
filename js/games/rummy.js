// Classic Cards — games/rummy.js
// Classic (Straight) Rummy — distinct from Gin Rummy (next in the build
// order): here players lay melds down on the table turn by turn and can
// lay off onto any meld immediately, rather than holding everything
// until a final knock. No betting, no bankroll — this reuses Crazy
// Eights' turn-based AI + round/game scoring pattern instead.

import { createDeck, shuffle, SUIT_SYMBOL } from "../core/deck.js";
import { isValidMeld, canLayOff, cardPoints, handValue, findGreedyMelds } from "../core/meld-logic.js";
import { chance, pickWeighted } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "rummy";
export const name = "Rummy";

export const defaultSettings = {
  aiDifficulty: "medium",
  targetScore: 100,
  handSize: 10, // standard 2-player deal
};

// ---------------------------------------------------------------
// Settings sheet
// ---------------------------------------------------------------

export function renderSettings(settings) {
  const s = { ...defaultSettings, ...settings };
  return `
    <div class="settings-list">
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
    </div>
    <p class="settings-empty-note">Official rules apply by default: draw one card (stock or discard), lay down any valid sets (3-4 of a kind) or runs (3+ consecutive, same suit) from your hand, lay individual cards off onto any existing meld, then discard one card to end your turn. First to empty their hand wins the round; the winner scores the value of every card left in the opponent's hand.</p>
  `;
}

// ---------------------------------------------------------------
// Mount
// ---------------------------------------------------------------

export function mount(container, { mode = "single" } = {}) {
  const settings = { ...defaultSettings, ...State.getGameSettings(id, defaultSettings) };

  container.classList.add("table-surface");
  container.innerHTML = "";
  container.style.setProperty("--card-w", "46px");
  container.style.setProperty("--card-h", "65px");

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
  let session = { player: 0, ai: 0 };
  let R = null;
  let selected = [];
  let pendingLayoffCard = null;
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, actionsEl, tableZoneEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="card-zone" data-el="table-zone" style="height:340px; position:absolute; left:0; top:40px; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; bottom:150px; padding:0 12px; box-sizing:border-box;" hidden></div>
    `;
    statusEl = container.querySelector('[data-el="status"]');
    tableZoneEl = container.querySelector('[data-el="table-zone"]');
    actionsEl = container.querySelector('[data-el="actions"]');
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }
  function handPositions(count, y) {
    const { width } = rect();
    const cardW = 46;
    const spacing = Math.min(30, Math.max(14, (width * 0.92) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + cardW;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y }));
  }
  function playerHandY() {
    return rect().height - 150;
  }
  function aiHandY() {
    return 6;
  }
  function stockPos() {
    const { width } = rect();
    return { x: width * 0.34 - 23, y: 130 };
  }
  function discardPos() {
    const { width } = rect();
    return { x: width * 0.62 - 23, y: 130 };
  }
  function meldSlotPos(owner, index, cardIndexInMeld) {
    const { width } = rect();
    const row = owner === "player" ? 200 : 40;
    const laneWidth = Math.min(width / 3, 110);
    const startX = 10 + index * laneWidth;
    return { x: startX + cardIndexInMeld * 16, y: row };
  }

  // ---------------- card DOM ----------------

  function buildCardEl(card) {
    const el = document.createElement("div");
    el.className = "card card--compact";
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
    tableZoneEl.appendChild(el);
    cardEls.set(card.uid, el);
    return el;
  }
  function placeInstant(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transition = "none";
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.style.zIndex = String(Math.round(pos.y) + 10);
    el.classList.toggle("card--flipped", !!faceUp);
    void el.offsetWidth;
    el.style.transition = "";
  }
  function moveTo(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.style.zIndex = String(Math.round(pos.y) + 10);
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
    const positions = handPositions(R.hands[who].length, y);
    R.hands[who].forEach((card, i) => {
      const pos = { ...positions[i] };
      if (who === "player" && selected.includes(card.uid)) pos.y -= 14;
      moveTo(card, pos, who === "player");
    });
  }

  function renderMelds() {
    for (const owner of ["player", "ai"]) {
      R.melds[owner].forEach((meld, mIndex) => {
        meld.forEach((card, cIndex) => {
          placeInstant(card, meldSlotPos(owner, mIndex, cIndex), true);
          const el = cardEls.get(card.uid);
          if (el) {
            el.dataset.meldOwner = owner;
            el.dataset.meldIndex = String(mIndex);
          }
        });
      });
    }
  }

  function renderPiles() {
    if (R.stock.length > 0) placeInstant(R.stock[R.stock.length - 1], stockPos(), false);
    if (R.discard.length > 0) placeInstant(R.discard[R.discard.length - 1], discardPos(), true);
  }

  // ---------------- round setup ----------------

  function newRoundState() {
    const deck = shuffle(createDeck());
    const playerHand = deck.splice(0, settings.handSize);
    const aiHand = deck.splice(0, settings.handSize);
    const discard = [deck.pop()];
    return {
      stock: deck,
      discard,
      hands: { player: playerHand, ai: aiHand },
      melds: { player: [], ai: [] },
      turn: "player",
      phase: "draw",
      over: false,
    };
  }

  function dealAndStart() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    selected = [];
    pendingLayoffCard = null;

    R = newRoundState();
    const sp = stockPos();
    for (const c of [...R.hands.player, ...R.hands.ai, ...R.stock, R.discard[0]]) {
      placeInstant(c, sp, false);
    }

    setStatus("Dealing\u2026");
    const pTargets = handPositions(R.hands.player.length, playerHandY());
    const aTargets = handPositions(R.hands.ai.length, aiHandY());

    let delay = 100;
    for (let i = 0; i < settings.handSize; i++) {
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.player[i], pTargets[i], true);
      }, delay);
      delay += 70;
      later(() => {
        Audio.sfx("deal");
        moveTo(R.hands.ai[i], aTargets[i], false);
      }, delay);
      delay += 70;
    }
    later(() => {
      Audio.sfx("flip");
      moveTo(R.discard[0], discardPos(), true);
    }, delay + 100);

    later(() => {
      renderPiles();
      beginTurn();
    }, delay + 500);
  }

  // ---------------- turn flow ----------------

  function beginTurn() {
    if (destroyed || R.over) return;
    R.phase = "draw";
    selected = [];
    pendingLayoffCard = null;
    if (R.turn === "player") {
      setStatus("Your Turn \u2014 Draw a card");
      showDrawPrompt();
    } else {
      setStatus("Opponent is thinking\u2026");
      hideActions();
      later(() => aiTakeTurn(), 700 + Math.random() * 500);
    }
  }

  function hideActions() {
    actionsEl.hidden = true;
  }

  function showDrawPrompt() {
    actionsEl.hidden = false;
    actionsEl.innerHTML = `
      <button class="btn" data-act="draw-stock">Draw Stock</button>
      <button class="btn" data-act="draw-discard">Take Discard</button>
    `;
    actionsEl.querySelectorAll("[data-act]").forEach((btn) => btn.addEventListener("click", () => onDrawChoice(btn.dataset.act)));
  }

  function onDrawChoice(act) {
    if (R.phase !== "draw") return;
    const drawFromStock = act === "draw-stock";
    if (drawFromStock && R.stock.length === 0) return;
    if (!drawFromStock && R.discard.length === 0) return;

    const card = drawFromStock ? R.stock.pop() : R.discard.pop();
    R.hands.player.push(card);
    Audio.sfx(drawFromStock ? "shuffle" : "flip");

    const from = drawFromStock ? stockPos() : discardPos();
    placeInstant(card, from, drawFromStock ? false : true);
    const targets = handPositions(R.hands.player.length, playerHandY());
    later(() => moveTo(card, targets[targets.length - 1], true), 30);
    renderPiles();

    R.phase = "play";
    showPlayActions();
  }

  function showPlayActions() {
    actionsEl.hidden = false;
    actionsEl.innerHTML = `
      <button class="btn" data-act="meld">Meld Selected</button>
      <button class="btn" data-act="layoff">Lay Off</button>
      <button class="btn btn--ghost" data-act="discard">Discard Selected</button>
    `;
    actionsEl.querySelectorAll("[data-act]").forEach((btn) => btn.addEventListener("click", () => onPlayAction(btn.dataset.act)));
  }

  function onPlayAction(act) {
    const cards = R.hands.player.filter((c) => selected.includes(c.uid));
    if (act === "discard") {
      if (cards.length !== 1) {
        setStatus("Select exactly one card to discard.");
        return;
      }
      return doDiscard("player", cards[0]);
    }
    if (act === "meld") {
      if (!isValidMeld(cards)) {
        setStatus("Not a valid set or run \u2014 try again.");
        return;
      }
      R.hands.player = R.hands.player.filter((c) => !selected.includes(c.uid));
      R.melds.player.push(cards);
      Audio.sfx("flip");
      selected = [];
      setStatus("Meld played! Meld more, lay off, or discard to end your turn.");
      renderHand("player");
      renderMelds();
      checkPlayerWin();
      if (!R.over) showPlayActions();
      return;
    }
    if (act === "layoff") {
      if (cards.length !== 1) {
        setStatus("Select exactly one card to lay off.");
        return;
      }
      pendingLayoffCard = cards[0];
      setStatus("Tap a meld on the table to lay that card off onto it.");
    }
  }

  function attemptLayoffOnto(owner, meldIndex) {
    if (!pendingLayoffCard) return;
    const meld = R.melds[owner][meldIndex];
    if (!canLayOff(meld, pendingLayoffCard)) {
      setStatus("That card doesn't fit there.");
      return;
    }
    R.hands.player = R.hands.player.filter((c) => c.uid !== pendingLayoffCard.uid);
    meld.push(pendingLayoffCard);
    Audio.sfx("flip");
    selected = [];
    pendingLayoffCard = null;
    setStatus("Laid off! Meld more, lay off, or discard to end your turn.");
    renderHand("player");
    renderMelds();
    checkPlayerWin();
    if (!R.over) showPlayActions();
  }

  function doDiscard(who, card) {
    R.hands[who] = R.hands[who].filter((c) => c.uid !== card.uid);
    R.discard.push(card);
    Audio.sfx("deal");
    moveTo(card, discardPos(), true);
    if (who === "player") {
      for (const prev of R.discard.slice(0, -1)) removeCardEl(prev);
      renderHand("player");
    }
    selected = [];
    pendingLayoffCard = null;
    hideActions();

    if (R.hands[who].length === 0) {
      R.over = true;
      return later(() => endRound(who), 500);
    }
    later(() => {
      R.turn = who === "player" ? "ai" : "player";
      beginTurn();
    }, 400);
  }

  function checkPlayerWin() {
    if (R.hands.player.length === 0) {
      R.over = true;
      later(() => endRound("player"), 400);
    }
  }

  // ---------------- selection (tap) ----------------

  container.addEventListener("click", (e) => {
    if (!R || R.over) return;

    const cardEl = e.target.closest(".card");
    if (cardEl && R.phase === "play" && R.turn === "player") {
      const uid = Number(cardEl.dataset.uid);
      if (R.hands.player.some((c) => c.uid === uid)) {
        toggleSelect(uid);
        return;
      }
    }

    if (pendingLayoffCard) {
      const meldEl = e.target.closest("[data-meld-owner]");
      if (meldEl) {
        attemptLayoffOnto(meldEl.dataset.meldOwner, Number(meldEl.dataset.meldIndex));
      }
    }
  });

  function toggleSelect(uid) {
    const idx = selected.indexOf(uid);
    if (idx === -1) selected.push(uid);
    else selected.splice(idx, 1);
    renderHand("player");
  }

  // ---------------- AI turn ----------------

  function aiTakeTurn() {
    if (destroyed || R.over) return;
    const difficulty = settings.aiDifficulty;

    const topDiscard = R.discard[R.discard.length - 1];
    let tookDiscard = false;
    if (topDiscard) {
      const wouldHelp =
        findGreedyMelds([...R.hands.ai, topDiscard]).some((m) => m.some((c) => c.uid === topDiscard.uid)) ||
        R.melds.player.concat(R.melds.ai).some((meld) => canLayOff(meld, topDiscard));
      const takeChance = { easy: 0.5, medium: 0.75, hard: 0.9 }[difficulty] ?? 0.75;
      if (wouldHelp && chance(takeChance)) tookDiscard = true;
    }

    const card = tookDiscard ? R.discard.pop() : R.stock.length > 0 ? R.stock.pop() : R.discard.shift();
    R.hands.ai.push(card);
    Audio.sfx(tookDiscard ? "flip" : "shuffle");
    const from = tookDiscard ? discardPos() : stockPos();
    placeInstant(card, from, false);
    const targets = handPositions(R.hands.ai.length, aiHandY());
    later(() => moveTo(card, targets[targets.length - 1], false), 30);
    renderPiles();

    later(() => aiMeldPhase(), 700);
  }

  function aiMeldPhase() {
    const melds = findGreedyMelds(R.hands.ai);
    const minHold = { easy: 1, medium: 0, hard: 0 }[settings.aiDifficulty] ?? 0;
    const meldsToPlay = settings.aiDifficulty === "easy" ? melds.slice(0, Math.max(0, melds.length - minHold)) : melds;

    for (const meld of meldsToPlay) {
      R.hands.ai = R.hands.ai.filter((c) => !meld.some((m) => m.uid === c.uid));
      R.melds.ai.push(meld);
    }
    if (meldsToPlay.length > 0) {
      Audio.sfx("flip");
      renderMelds();
      renderHand("ai");
    }

    const allMelds = [
      ...R.melds.player.map((m, i) => ({ owner: "player", index: i, meld: m })),
      ...R.melds.ai.map((m, i) => ({ owner: "ai", index: i, meld: m })),
    ];
    for (const card of [...R.hands.ai]) {
      const target = allMelds.find((entry) => canLayOff(entry.meld, card));
      if (target) {
        target.meld.push(card);
        R.hands.ai = R.hands.ai.filter((c) => c.uid !== card.uid);
      }
    }
    renderHand("ai");
    renderMelds();

    if (R.hands.ai.length === 0) {
      R.over = true;
      return later(() => endRound("ai"), 500);
    }

    later(() => aiDiscard(), 500);
  }

  function aiDiscard() {
    const hand = R.hands.ai;
    const scored = hand.map((c) => ({ move: c, weight: cardPoints(c) + 1 }));
    const choice = pickWeighted(scored);
    doDiscard("ai", choice);
  }

  // ---------------- round / game end ----------------

  function endRound(winner) {
    R.over = true;
    hideActions();
    const loser = winner === "player" ? "ai" : "player";
    const points = handValue(R.hands[loser]);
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

  window.addEventListener("resize", onResize);
  function onResize() {
    if (!R) return;
    renderHand("player");
    renderHand("ai");
    renderMelds();
    renderPiles();
  }

  // ---------------- boot ----------------

  buildChrome();
  dealAndStart();

  return {
    unmount() {
      destroyed = true;
      for (const t of timers) clearTimeout(t);
      window.removeEventListener("resize", onResize);
    },
  };
}
