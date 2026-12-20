// Classic Cards — games/hearts.js
// Hearts is the first true 4-player game in this app — everything else
// so far has been heads-up (one human, one AI/house). Seating is fixed
// clockwise as You -> Left -> Top -> Right -> You, matching the visual
// layout (opponents at left/top/right, player at bottom). That same
// clockwise order drives both trick-taking turn order and the pass
// direction each hand (left, right, across, hold — repeating every 4
// hands, the traditional rotation).
//
// Because there are 3 AI seats instead of 1, this reuses the shape of
// ai-core.js's contract (no hidden info, difficulty = skill not luck)
// but implements its own heuristics locally — trick-taking strategy
// doesn't fit ai-core's card-adjacency-style contract.

import { createDeck, shuffle, SUIT_SYMBOL } from "../core/deck.js";
import { POKER_RANK_VALUE as RANK_VALUE } from "../core/poker-hand.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "hearts";
export const name = "Hearts";

const ORDER = ["you", "left", "top", "right"];
const PASS_CYCLE = ["left", "right", "across", "hold"];
const LABELS = { you: "You", left: "Left", top: "Top", right: "Right" };

export const defaultSettings = {
  aiDifficulty: "medium",
  targetScore: 100,
  shootTheMoonEnabled: true,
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
        <span class="setting-row__label">Target Score</span>
        <select class="btn btn--small" data-game-setting="targetScore" data-game="${id}">
          ${[50, 100, 150].map((n) => `<option value="${n}" ${s.targetScore === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: Shooting the Moon</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="shootTheMoonEnabled" data-game="${id}" ${s.shootTheMoonEnabled ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. Lowest score wins. Whoever holds the 2 of clubs leads the first trick; you must follow suit if able. Hearts can't be led until broken, and hearts/the Queen of Spades can't be played on the first trick unless that's all you have. Cards pass left, right, across, then hold — repeating every 4 hands.</p>
  `;
}

// ---------------------------------------------------------------
// Pure rules logic (unit-tested independently of the DOM)
// ---------------------------------------------------------------

function cardPoints(card) {
  if (card.suit === "hearts") return 1;
  if (card.suit === "spades" && card.rank === "Q") return 13;
  return 0;
}

function legalPlays(hand, { ledSuit, heartsBroken, isFirstTrick, isLeading }) {
  if (isLeading) {
    if (isFirstTrick) return hand.filter((c) => c.rank === "2" && c.suit === "clubs");
    const nonHearts = hand.filter((c) => c.suit !== "hearts");
    if (!heartsBroken && nonHearts.length > 0) return nonHearts;
    return hand;
  }
  const followSuit = hand.filter((c) => c.suit === ledSuit);
  if (followSuit.length > 0) return followSuit;
  if (isFirstTrick) {
    const safe = hand.filter((c) => c.suit !== "hearts" && !(c.suit === "spades" && c.rank === "Q"));
    if (safe.length > 0) return safe;
    return hand;
  }
  return hand;
}

function trickWinner(plays, ledSuit) {
  const followingLed = plays.filter((p) => p.card.suit === ledSuit);
  let best = followingLed[0];
  for (const p of followingLed) {
    if (RANK_VALUE[p.card.rank] > RANK_VALUE[best.card.rank]) best = p;
  }
  return best.player;
}

function handScores(collected, shootTheMoonEnabled) {
  const raw = {};
  for (const p of ORDER) raw[p] = collected[p].reduce((s, c) => s + cardPoints(c), 0);
  if (shootTheMoonEnabled) {
    const shooter = Object.entries(raw).find(([, pts]) => pts === 26);
    if (shooter) {
      const result = {};
      for (const p of ORDER) result[p] = p === shooter[0] ? 0 : 26;
      return { scores: result, shotMoon: shooter[0] };
    }
  }
  return { scores: raw, shotMoon: null };
}

function recipientOf(player, direction) {
  const idx = ORDER.indexOf(player);
  if (direction === "left") return ORDER[(idx + 1) % 4];
  if (direction === "right") return ORDER[(idx + 3) % 4];
  if (direction === "across") return ORDER[(idx + 2) % 4];
  return player;
}

// ---------------------------------------------------------------
// AI heuristics — each bot only ever looks at its own hand and the
// cards visible on the table, never another player's hand.
// ---------------------------------------------------------------

function aiChoosePass(hand) {
  const scored = hand.map((c) => {
    let danger;
    if (c.suit === "spades" && c.rank === "Q") danger = 100;
    else if (c.suit === "spades" && (c.rank === "A" || c.rank === "K")) danger = 50 + RANK_VALUE[c.rank];
    else if (c.suit === "hearts") danger = 20 + RANK_VALUE[c.rank];
    else danger = RANK_VALUE[c.rank] * 0.1;
    return { card: c, danger };
  });
  return scored
    .sort((a, b) => b.danger - a.danger)
    .slice(0, 3)
    .map((s) => s.card);
}

function aiChoosePlay(legal, { trick, ledSuit, isLeading }, difficulty) {
  if (legal.length === 1) return legal[0];

  const randomness = { easy: 0.35, medium: 0.15, hard: 0.03 }[difficulty] ?? 0.15;
  if (chance(randomness)) return legal[Math.floor(Math.random() * legal.length)];

  if (isLeading) {
    return [...legal].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
  }

  const followingSuit = legal[0].suit === ledSuit;
  if (followingSuit) {
    const highestInTrick = Math.max(...trick.filter((p) => p.card.suit === ledSuit).map((p) => RANK_VALUE[p.card.rank]));
    const losingOptions = legal.filter((c) => RANK_VALUE[c.rank] < highestInTrick);
    if (losingOptions.length > 0) {
      return [...losingOptions].sort((a, b) => RANK_VALUE[b.rank] - RANK_VALUE[a.rank])[0];
    }
    return [...legal].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
  }

  // Void in led suit — dump the most dangerous card we're holding.
  const qs = legal.find((c) => c.suit === "spades" && c.rank === "Q");
  if (qs) return qs;
  const hearts = legal.filter((c) => c.suit === "hearts").sort((a, b) => RANK_VALUE[b.rank] - RANK_VALUE[a.rank]);
  if (hearts.length > 0) return hearts[0];
  return [...legal].sort((a, b) => RANK_VALUE[b.rank] - RANK_VALUE[a.rank])[0];
}

// ---------------------------------------------------------------
// Mount
// ---------------------------------------------------------------

export function mount(container, { mode = "single" } = {}) {
  const settings = { ...defaultSettings, ...State.getGameSettings(id, defaultSettings) };

  container.classList.add("table-surface");
  container.innerHTML = "";
  container.style.setProperty("--card-w", "42px");
  container.style.setProperty("--card-h", "59px");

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
  let session = { you: 0, left: 0, top: 0, right: 0 };
  let R = null;
  let selected = [];
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, scoreEl, actionsEl, tableZoneEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="score" style="position:absolute; left:0; width:100%; top:30px;"></div>
      <div class="card-zone" data-el="table-zone" style="height:420px; position:absolute; left:0; top:56px; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; bottom:130px; padding:0 12px; box-sizing:border-box;" hidden></div>
    `;
    statusEl = container.querySelector('[data-el="status"]');
    scoreEl = container.querySelector('[data-el="score"]');
    tableZoneEl = container.querySelector('[data-el="table-zone"]');
    actionsEl = container.querySelector('[data-el="actions"]');
  }

  function setStatus(text) {
    statusEl.textContent = text;
  }
  function updateScoreboard() {
    scoreEl.textContent = ORDER.map((p) => `${LABELS[p]}: ${session[p]}`).join("   ");
  }

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }
  function fanPositions(count, y, spread) {
    const { width } = rect();
    const cardW = 42;
    const spacing = Math.min(spread, Math.max(12, (width * 0.85) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + cardW;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y }));
  }
  function stackPositions(count, x, spread) {
    const { height } = rect();
    const spacing = Math.min(spread, Math.max(8, (height * 0.5) / Math.max(count - 1, 1)));
    const totalH = spacing * Math.max(count - 1, 0);
    const startY = height / 2 - totalH / 2 - 100;
    return Array.from({ length: count }, (_, i) => ({ x, y: startY + spacing * i }));
  }
  function youY() {
    return rect().height - 130;
  }
  function topY() {
    return 6;
  }
  function leftX() {
    return 4;
  }
  function rightX() {
    return rect().width - 46;
  }
  function centerPos(player) {
    const { width, height } = rect();
    const cx = width / 2 - 21;
    const cy = height / 2 - 40;
    const offset = 46;
    if (player === "you") return { x: cx, y: cy + offset };
    if (player === "top") return { x: cx, y: cy - offset };
    if (player === "left") return { x: cx - offset, y: cy };
    return { x: cx + offset, y: cy };
  }
  function deckPos() {
    const { width, height } = rect();
    return { x: width / 2 - 21, y: height / 2 - 30 };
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
    el.style.zIndex = String(Math.round(pos.y) + 100);
    el.classList.toggle("card--flipped", !!faceUp);
    void el.offsetWidth;
    el.style.transition = "";
  }
  function moveTo(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.style.zIndex = String(Math.round(pos.y) + 100);
    if (faceUp !== undefined) el.classList.toggle("card--flipped", faceUp);
  }
  function removeCardEl(card) {
    const el = cardEls.get(card.uid);
    if (el) {
      el.remove();
      cardEls.delete(card.uid);
    }
  }

  function renderHand(player) {
    const hand = R.hands[player];
    if (player === "you") {
      const positions = fanPositions(hand.length, youY(), 26);
      hand.forEach((card, i) => {
        const pos = { ...positions[i] };
        if (selected.includes(card.uid)) pos.y -= 14;
        moveTo(card, pos, true);
      });
    } else if (player === "top") {
      const positions = fanPositions(hand.length, topY(), 18);
      hand.forEach((card, i) => moveTo(card, positions[i], false));
    } else if (player === "left") {
      const positions = stackPositions(hand.length, leftX(), 10);
      hand.forEach((card, i) => moveTo(card, positions[i], false));
    } else {
      const positions = stackPositions(hand.length, rightX(), 10);
      hand.forEach((card, i) => moveTo(card, positions[i], false));
    }
  }
  function renderAllHands() {
    for (const p of ORDER) renderHand(p);
  }

  // ---------------- deal & pass ----------------

  function startHand() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    selected = [];

    const deck = shuffle(createDeck());
    R = {
      hands: {
        you: deck.splice(0, 13),
        left: deck.splice(0, 13),
        top: deck.splice(0, 13),
        right: deck.splice(0, 13),
      },
      collected: { you: [], left: [], top: [], right: [] },
      heartsBroken: false,
      tricksPlayed: 0,
      trick: [],
      trickLedSuit: null,
      leader: null,
      turnQueue: [],
      isFirstTrick: true,
      over: false,
    };

    const dp = deckPos();
    for (const p of ORDER) for (const c of R.hands[p]) placeInstant(c, dp, false);

    setStatus("Dealing\u2026");
    updateScoreboard();

    let delay = 60;
    for (let i = 0; i < 13; i++) {
      for (const p of ORDER) {
        const card = R.hands[p][i];
        later(() => {
          Audio.sfx("deal");
          const pos =
            p === "you"
              ? fanPositions(13, youY(), 26)[i]
              : p === "top"
              ? fanPositions(13, topY(), 18)[i]
              : p === "left"
              ? stackPositions(13, leftX(), 10)[i]
              : stackPositions(13, rightX(), 10)[i];
          moveTo(card, pos, p === "you");
        }, delay);
        delay += 22;
      }
    }

    later(() => startPassPhase(), delay + 300);
  }

  function startPassPhase() {
    R.handNumber = (R.handNumber ?? -1) + 1;
    R.passDirection = PASS_CYCLE[R.handNumber % 4];

    if (R.passDirection === "hold") {
      setStatus("No passing this hand.");
      return later(() => beginPlay(), 700);
    }

    R.pendingPasses = {};
    for (const p of ["left", "top", "right"]) {
      R.pendingPasses[p] = aiChoosePass(R.hands[p]);
    }

    setStatus(`Choose 3 cards to pass ${R.passDirection}.`);
    actionsEl.hidden = false;
    actionsEl.innerHTML = `<button class="btn" data-act="confirm-pass" disabled>Pass Selected</button>`;
    actionsEl.querySelector("[data-act]").addEventListener("click", () => confirmPass());
  }

  function togglePassSelect(uid) {
    const idx = selected.indexOf(uid);
    if (idx === -1) {
      if (selected.length >= 3) return;
      selected.push(uid);
    } else {
      selected.splice(idx, 1);
    }
    renderHand("you");
    const btn = actionsEl.querySelector("[data-act]");
    if (btn) btn.disabled = selected.length !== 3;
  }

  function confirmPass() {
    if (selected.length !== 3) return;
    R.pendingPasses.you = R.hands.you.filter((c) => selected.includes(c.uid));
    selected = [];
    actionsEl.hidden = true;
    setStatus(`Passing ${R.passDirection}\u2026`);

    const incoming = { you: [], left: [], top: [], right: [] };
    for (const giver of ORDER) {
      const cards = R.pendingPasses[giver];
      R.hands[giver] = R.hands[giver].filter((c) => !cards.includes(c));
      incoming[recipientOf(giver, R.passDirection)].push(...cards);
    }

    Audio.sfx("flip");
    let delay = 0;
    for (const giver of ORDER) {
      const recipient = recipientOf(giver, R.passDirection);
      for (const card of R.pendingPasses[giver]) {
        later(() => moveTo(card, centerPos(recipient), false), delay);
        delay += 60;
      }
    }

    later(() => {
      for (const p of ORDER) R.hands[p].push(...incoming[p]);
      renderAllHands();
      later(() => beginPlay(), 400);
    }, delay + 300);
  }

  // ---------------- trick play ----------------

  function beginPlay() {
    const leader = ORDER.find((p) => R.hands[p].some((c) => c.rank === "2" && c.suit === "clubs"));
    R.leader = leader;
    startTrick();
  }

  function clockwiseFrom(player) {
    const idx = ORDER.indexOf(player);
    return [0, 1, 2, 3].map((i) => ORDER[(idx + i) % 4]);
  }

  function startTrick() {
    R.trick = [];
    R.trickLedSuit = null;
    R.turnQueue = clockwiseFrom(R.leader);
    setStatus(R.leader === "you" ? "Your Lead" : `${LABELS[R.leader]} Leads`);
    advanceTrickTurn();
  }

  function advanceTrickTurn() {
    if (destroyed || R.over) return;
    if (R.trick.length === 4) return later(() => finishTrick(), 700);

    const player = R.turnQueue[R.trick.length];
    const isLeading = R.trick.length === 0;
    const legal = legalPlays(R.hands[player], {
      ledSuit: R.trickLedSuit,
      heartsBroken: R.heartsBroken,
      isFirstTrick: R.isFirstTrick,
      isLeading,
    });

    if (player === "you") {
      setStatus(isLeading ? "Your Lead" : "Your Turn");
      highlightLegal(legal);
      actionsEl.hidden = true;
    } else {
      setStatus(isLeading ? `${LABELS[player]} Leads` : `${LABELS[player]}'s Turn`);
      clearHighlight();
      later(() => {
        const card = aiChoosePlay(legal, { trick: R.trick, ledSuit: R.trickLedSuit, isLeading }, settings.aiDifficulty);
        playCard(player, card);
      }, 500 + Math.random() * 500);
    }
  }

  function highlightLegal(legal) {
    const legalUids = new Set(legal.map((c) => c.uid));
    for (const c of R.hands.you) {
      const el = cardEls.get(c.uid);
      if (!el) continue;
      el.style.opacity = legalUids.has(c.uid) ? "1" : "0.55";
    }
  }
  function clearHighlight() {
    for (const c of R.hands.you) {
      const el = cardEls.get(c.uid);
      if (el) el.style.opacity = "1";
    }
  }

  function playCard(player, card) {
    R.hands[player] = R.hands[player].filter((c) => c.uid !== card.uid);
    if (R.trick.length === 0) R.trickLedSuit = card.suit;
    if (card.suit === "hearts") R.heartsBroken = true;
    R.trick.push({ player, card });

    Audio.sfx("deal");
    clearHighlight();
    moveTo(card, centerPos(player), true);
    renderHand(player);

    later(() => advanceTrickTurn(), 400);
  }

  function onCardTap(uid) {
    // Must actually be the player's turn — a superficially "legal"
    // card isn't enough, since legality doesn't change based on whose
    // turn it is. Without this check, a tap during an AI's turn could
    // insert an out-of-order play and corrupt the trick.
    if (R.turnQueue[R.trick.length] !== "you") return;
    const card = R.hands.you.find((c) => c.uid === uid);
    if (!card) return;
    const isLeading = R.trick.length === 0;
    const legal = legalPlays(R.hands.you, {
      ledSuit: R.trickLedSuit,
      heartsBroken: R.heartsBroken,
      isFirstTrick: R.isFirstTrick,
      isLeading,
    });
    if (!legal.some((c) => c.uid === uid)) return;
    playCard("you", card);
  }

  function finishTrick() {
    const winner = trickWinner(R.trick, R.trickLedSuit);
    R.collected[winner].push(...R.trick.map((p) => p.card));
    for (const p of R.trick) removeCardEl(p.card);

    R.tricksPlayed++;
    R.isFirstTrick = false;
    R.leader = winner;

    setStatus(winner === "you" ? "You won the trick" : `${LABELS[winner]} won the trick`);

    if (R.tricksPlayed >= 13) {
      return later(() => endHand(), 700);
    }
    later(() => startTrick(), 700);
  }

  // ---------------- input ----------------

  container.addEventListener("click", (e) => {
    if (!R || R.over) return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const uid = Number(cardEl.dataset.uid);
    if (!R.hands.you.some((c) => c.uid === uid)) return;

    if (actionsEl && !actionsEl.hidden && actionsEl.querySelector('[data-act="confirm-pass"]')) {
      togglePassSelect(uid);
      return;
    }
    if (R.trick) onCardTap(uid);
  });

  // ---------------- hand / game end ----------------

  function endHand() {
    R.over = true;
    const { scores, shotMoon } = handScores(R.collected, settings.shootTheMoonEnabled);
    for (const p of ORDER) session[p] += scores[p];
    updateScoreboard();

    const target = settings.targetScore;
    const anyOver = ORDER.some((p) => session[p] >= target);
    const lowest = Math.min(...ORDER.map((p) => session[p]));
    const leadersAtLowest = ORDER.filter((p) => session[p] === lowest);
    const gameOver = anyOver && leadersAtLowest.length === 1;

    const rows = ORDER.map((p) => [`${LABELS[p]}:`, `${scores[p]} this hand \u2014 ${session[p]} total`]);
    if (shotMoon) rows.unshift([`${LABELS[shotMoon]} shot the moon!`, ""]);

    if (gameOver) {
      const winner = leadersAtLowest[0];
      const previousBest = State.getGameData(id, "bestScore", Infinity);
      if (session.you < previousBest) State.setGameData(id, "bestScore", session.you);
      const bestScore = Math.min(session.you, previousBest);
      showEndOverlay({
        headline: winner === "you" ? "You Won!" : `${LABELS[winner]} Wins`,
        rows: [...rows, ["Your Best Score (lower is better):", `${bestScore}`]],
        primaryLabel: "Play Again",
        primaryAction: () => {
          session = { you: 0, left: 0, top: 0, right: 0 };
          startHand();
        },
      });
      return;
    }

    showEndOverlay({
      headline: "Hand Complete",
      rows,
      primaryLabel: "Continue",
      primaryAction: () => startHand(),
    });
  }

  function showEndOverlay({ headline, rows, primaryLabel, primaryAction }) {
    Audio.sfx(headline.startsWith("You Won") ? "win" : "flip");
    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">${headline}</h2>
        <div class="end-card__stats">
          ${rows.map(([l, v]) => `<div>${l} ${v}</div>`).join("")}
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
    renderAllHands();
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
