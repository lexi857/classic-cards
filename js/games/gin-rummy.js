// Classic Cards — games/gin-rummy.js
// Gin Rummy — distinct from Rummy: melds stay hidden in hand the whole
// game (never laid down turn by turn). Every turn is just draw then
// discard, until someone can legally knock (10 or less deadwood) or
// goes Gin (0 deadwood). Scoring, lay-offs, and the undercut penalty
// all key off core/meld-logic.js's optimal deadwood arrangement — this
// is the one game where "best possible melds" has to be computed by
// the system rather than chosen by a player, since nothing is visible
// until the knock.

import { createDeck, shuffle, SUIT_SYMBOL } from "../core/deck.js";
import { bestMeldArrangement, canLayOff, cardPoints, handValue } from "../core/meld-logic.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "gin-rummy";
export const name = "Gin Rummy";

export const defaultSettings = {
  knockLimit: 10,
  ginBonus: 25,
  undercutBonus: 25,
  aiDifficulty: "medium",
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
        <span class="setting-row__label">AI Difficulty</span>
        <select class="btn btn--small" data-game-setting="aiDifficulty" data-game="${id}">
          <option value="easy" ${s.aiDifficulty === "easy" ? "selected" : ""}>Easy</option>
          <option value="medium" ${s.aiDifficulty === "medium" ? "selected" : ""}>Medium</option>
          <option value="hard" ${s.aiDifficulty === "hard" ? "selected" : ""}>Hard</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Knock Limit</span>
        <select class="btn btn--small" data-game-setting="knockLimit" data-game="${id}">
          ${[10, 8, 5, 0].map((n) => `<option value="${n}" ${s.knockLimit === n ? "selected" : ""}>${n === 0 ? "Gin only" : n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Winning Score</span>
        <select class="btn btn--small" data-game-setting="targetScore" data-game="${id}">
          ${[50, 100, 150, 200].map((n) => `<option value="${n}" ${s.targetScore === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. Melds stay hidden in your hand — nothing is laid down until someone knocks. Draw one card, then discard (or knock instead, if your deadwood is ${s.knockLimit} or less). Going Gin (0 deadwood) blocks your opponent from laying off and earns a ${s.ginBonus}-point bonus. If you knock with equal or higher deadwood than your opponent after lay-offs, they "undercut" you: they score the difference plus a ${s.undercutBonus}-point bonus.</p>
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
  let selectedUid = null;
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, actionsEl, tableZoneEl, deadwoodHintEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="deadwood-hint" style="position:absolute; left:0; width:100%; top:340px;"></div>
      <div class="card-zone" data-el="table-zone" style="height:340px; position:absolute; left:0; top:40px; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; bottom:150px; padding:0 12px; box-sizing:border-box;" hidden></div>
    `;
    statusEl = container.querySelector('[data-el="status"]');
    tableZoneEl = container.querySelector('[data-el="table-zone"]');
    actionsEl = container.querySelector('[data-el="actions"]');
    deadwoodHintEl = container.querySelector('[data-el="deadwood-hint"]');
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
      if (who === "player" && card.uid === selectedUid) pos.y -= 14;
      moveTo(card, pos, who === "player");
    });
  }

  function renderPiles() {
    if (R.stock.length > 0) placeInstant(R.stock[R.stock.length - 1], stockPos(), false);
    if (R.discard.length > 0) placeInstant(R.discard[R.discard.length - 1], discardPos(), true);
  }

  function updateDeadwoodHint() {
    if (!R || R.turn !== "player" || R.phase !== "play") {
      deadwoodHintEl.textContent = "";
      return;
    }
    const { deadwoodValue } = bestMeldArrangement(R.hands.player);
    deadwoodHintEl.textContent = `Your best deadwood right now: ${deadwoodValue}`;
  }

  // ---------------- round setup ----------------

  function newRoundState() {
    const deck = shuffle(createDeck());
    const playerHand = deck.splice(0, 10);
    const aiHand = deck.splice(0, 10);
    const discard = [deck.pop()];
    return {
      stock: deck,
      discard,
      hands: { player: playerHand, ai: aiHand },
      turn: "player",
      phase: "draw",
      over: false,
    };
  }

  function dealAndStart() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    selectedUid = null;

    R = newRoundState();
    const sp = stockPos();
    for (const c of [...R.hands.player, ...R.hands.ai, ...R.stock, R.discard[0]]) {
      placeInstant(c, sp, false);
    }

    setStatus("Dealing\u2026");
    const pTargets = handPositions(R.hands.player.length, playerHandY());
    const aTargets = handPositions(R.hands.ai.length, aiHandY());

    let delay = 100;
    for (let i = 0; i < 10; i++) {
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

    if (R.stock.length <= 2) {
      setStatus("Stock exhausted \u2014 hand is a wash.");
      return later(() => showEndOverlay({ headline: "No Score \u2014 Redeal", rows: [], highest: State.getHighestScore(id), primaryLabel: "Continue", primaryAction: () => dealAndStart() }), 800);
    }

    R.phase = "draw";
    selectedUid = null;
    updateDeadwoodHint();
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
    updateDeadwoodHint();
    showPlayActions();
  }

  function showPlayActions() {
    actionsEl.hidden = false;

    if (!selectedUid) {
      actionsEl.innerHTML = `<button class="btn btn--ghost" data-act="discard" disabled>Discard Selected</button>`;
      return;
    }

    // Knock eligibility must be based on the hand AFTER the selected
    // card is discarded, not before — discarding a card that happens
    // to be part of the current best arrangement could change what the
    // optimal melds even are, so this has to be recomputed fresh.
    const remaining = R.hands.player.filter((c) => c.uid !== selectedUid);
    const { deadwoodValue } = bestMeldArrangement(remaining);
    const canKnock = deadwoodValue <= settings.knockLimit;

    actionsEl.innerHTML = `
      <button class="btn btn--ghost" data-act="discard">Discard Selected</button>
      ${canKnock ? `<button class="btn" data-act="knock">${deadwoodValue === 0 ? "Go Gin" : "Knock"}</button>` : ""}
    `;
    actionsEl.querySelectorAll("[data-act]").forEach((btn) => btn.addEventListener("click", () => onPlayAction(btn.dataset.act)));
  }

  function onPlayAction(act) {
    if (!selectedUid) return;
    const card = R.hands.player.find((c) => c.uid === selectedUid);
    if (!card) return;

    if (act === "discard") {
      return doDiscard("player", card, false);
    }
    if (act === "knock") {
      return doDiscard("player", card, true);
    }
  }

  function doDiscard(who, card, isKnock) {
    R.hands[who] = R.hands[who].filter((c) => c.uid !== card.uid);
    R.discard.push(card);
    Audio.sfx("deal");
    moveTo(card, discardPos(), true);
    if (who === "player") {
      for (const prev of R.discard.slice(0, -1)) removeCardEl(prev);
      renderHand("player");
    }
    selectedUid = null;
    hideActions();
    deadwoodHintEl.textContent = "";

    if (isKnock) {
      R.over = true;
      return later(() => resolveKnock(who), 500);
    }

    later(() => {
      R.turn = who === "player" ? "ai" : "player";
      beginTurn();
    }, 400);
  }

  // ---------------- selection (tap) ----------------

  container.addEventListener("click", (e) => {
    if (!R || R.over || R.phase !== "play" || R.turn !== "player") return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const uid = Number(cardEl.dataset.uid);
    if (!R.hands.player.some((c) => c.uid === uid)) return;
    selectedUid = selectedUid === uid ? null : uid;
    renderHand("player");
    showPlayActions();
  });

  // ---------------- AI turn ----------------

  function aiTakeTurn() {
    if (destroyed || R.over) return;
    const difficulty = settings.aiDifficulty;

    const topDiscard = R.discard[R.discard.length - 1];
    let tookDiscard = false;
    if (topDiscard) {
      const withoutDiscard = bestMeldArrangement(R.hands.ai).deadwoodValue;
      const withDiscard = bestMeldArrangement([...R.hands.ai, topDiscard]).deadwoodValue;
      const takeChance = { easy: 0.4, medium: 0.7, hard: 0.9 }[difficulty] ?? 0.7;
      if (withDiscard < withoutDiscard && chance(takeChance)) tookDiscard = true;
    }

    const card = tookDiscard ? R.discard.pop() : R.stock.length > 0 ? R.stock.pop() : R.discard.shift();
    R.hands.ai.push(card);
    Audio.sfx(tookDiscard ? "flip" : "shuffle");
    const from = tookDiscard ? discardPos() : stockPos();
    placeInstant(card, from, false);
    const targets = handPositions(R.hands.ai.length, aiHandY());
    later(() => moveTo(card, targets[targets.length - 1], false), 30);
    renderPiles();

    later(() => aiPlayPhase(), 700);
  }

  function aiPlayPhase() {
    const { deadwood } = bestMeldArrangement(R.hands.ai);

    const pool = deadwood.length > 0 ? deadwood : R.hands.ai;
    let discardChoice;
    if (settings.aiDifficulty === "easy" && chance(0.35)) {
      discardChoice = pool[Math.floor(Math.random() * pool.length)];
    } else {
      discardChoice = [...pool].sort((a, b) => cardPoints(b) - cardPoints(a))[0];
    }

    // Knock decision must use the hand AFTER this specific discard,
    // same correctness requirement as the player's UI.
    const remaining = R.hands.ai.filter((c) => c.uid !== discardChoice.uid);
    const { deadwoodValue: postDiscardDeadwood } = bestMeldArrangement(remaining);
    const canKnock = postDiscardDeadwood <= settings.knockLimit;
    const shouldKnock = canKnock && (postDiscardDeadwood === 0 || chance({ easy: 0.5, medium: 0.75, hard: 0.9 }[settings.aiDifficulty] ?? 0.75));

    doDiscard("ai", discardChoice, shouldKnock);
  }

  // ---------------- knock resolution ----------------

  function resolveKnock(knocker) {
    const opponent = knocker === "player" ? "ai" : "player";
    const knockerArrangement = bestMeldArrangement(R.hands[knocker]);
    const wentGin = knockerArrangement.deadwoodValue === 0;

    const opponentArrangement = bestMeldArrangement(R.hands[opponent]);
    let opponentDeadwood = [...opponentArrangement.deadwood];
    let layOffValue = 0;

    if (!wentGin) {
      let changed = true;
      while (changed) {
        changed = false;
        for (const card of [...opponentDeadwood]) {
          const target = knockerArrangement.melds.find((m) => canLayOff(m, card));
          if (target) {
            target.push(card);
            layOffValue += cardPoints(card);
            opponentDeadwood = opponentDeadwood.filter((c) => c.uid !== card.uid);
            changed = true;
          }
        }
      }
    }

    const knockerDeadwoodValue = knockerArrangement.deadwoodValue;
    const opponentDeadwoodValue = handValue(opponentDeadwood);

    let winner, points, note;
    if (!wentGin && opponentDeadwoodValue <= knockerDeadwoodValue) {
      winner = opponent;
      points = opponentDeadwoodValue === knockerDeadwoodValue ? settings.undercutBonus : knockerDeadwoodValue - opponentDeadwoodValue + settings.undercutBonus;
      note = `Undercut! Opponent deadwood ${opponentDeadwoodValue} vs. knock deadwood ${knockerDeadwoodValue}.`;
    } else {
      winner = knocker;
      points = opponentDeadwoodValue - knockerDeadwoodValue + (wentGin ? settings.ginBonus : 0);
      note = wentGin ? `Gin! Opponent deadwood: ${opponentDeadwoodValue}.` : `Deadwood ${knockerDeadwoodValue} vs. ${opponentDeadwoodValue}${layOffValue > 0 ? ` (after ${layOffValue} laid off)` : ""}.`;
    }

    session[winner] += points;
    const winnerLabel = winner === "player" ? "You" : "Opponent";
    const gameOver = session.player >= settings.targetScore || session.ai >= settings.targetScore;
    const tied = session.player === session.ai;

    if (gameOver && !tied) {
      const playerWonGame = session.player > session.ai;
      State.recordScore(id, session.player);
      return later(() => showEndOverlay({
        headline: playerWonGame ? "You Won!" : "Opponent Won",
        rows: [[`Final Score:`, `${session.player} Points`], [`Opponent Score:`, `${session.ai} Points`]],
        highest: State.getHighestScore(id),
        primaryLabel: "Play Again",
        primaryAction: () => { session = { player: 0, ai: 0 }; dealAndStart(); },
      }), 300);
    }

    later(() => showEndOverlay({
      headline: `${winnerLabel} Won ${points} Points!`,
      rows: [[note, ""], [`Current Score:`, `${session.player} Points`], [`Opponent Score:`, `${session.ai} Points`]],
      highest: Math.max(State.getHighestScore(id), session.player),
      primaryLabel: "Continue",
      primaryAction: () => dealAndStart(),
    }), 300);
  }

  function showEndOverlay({ headline, rows, highest, primaryLabel, primaryAction }) {
    Audio.sfx(headline.includes("Won") ? "win" : "flip");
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
