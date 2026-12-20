// Classic Cards — games/solitaire.js
// Klondike Solitaire. Unlike every other game so far, this one has no
// opponent and no betting — it's the player against the deck. That means
// the win screen looks different from the rest of the app (no "Opponent
// Score" — there's no opponent), and there's no forced "loss" state:
// the player can always start a new game if they get stuck.

import { createDeck, shuffle, RANK_VALUE, RED_SUITS, SUITS, SUIT_SYMBOL } from "../core/deck.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "solitaire";
export const name = "Solitaire";

export const defaultSettings = {
  inputMethod: "tap", // "tap" | "drag"
  drawCount: 3, // 3 is the traditional/official draw; 1 is a common easier variant
  redealLimit: 0, // 0 = unlimited redeals (standard); house rule can cap this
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
        <span class="setting-row__label">Draw Count</span>
        <select class="btn btn--small" data-game-setting="drawCount" data-game="${id}">
          <option value="3" ${s.drawCount === 3 ? "selected" : ""}>Draw 3 (Official)</option>
          <option value="1" ${s.drawCount === 1 ? "selected" : ""}>Draw 1</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Redeal Limit</span>
        <select class="btn btn--small" data-game-setting="redealLimit" data-game="${id}">
          <option value="0" ${s.redealLimit === 0 ? "selected" : ""}>Unlimited (Official)</option>
          <option value="1" ${s.redealLimit === 1 ? "selected" : ""}>1 Redeal</option>
          <option value="3" ${s.redealLimit === 3 ? "selected" : ""}>3 Redeals</option>
        </select>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. Cards build down the tableau in alternating colors; only Kings may fill an empty column; foundations build up by suit from Ace to King.</p>
  `;
}

// ---------------------------------------------------------------
// Pure move-validation logic (unit-tested independently of the DOM)
// ---------------------------------------------------------------

function canStackOnTableau(targetTop, moving) {
  if (!targetTop) return moving.rank === "K";
  const oppositeColor = RED_SUITS.has(moving.suit) !== RED_SUITS.has(targetTop.suit);
  return oppositeColor && RANK_VALUE[moving.rank] === RANK_VALUE[targetTop.rank] - 1;
}

function canPlaceFoundation(foundationPile, moving) {
  if (foundationPile.length === 0) return moving.rank === "A";
  const top = foundationPile[foundationPile.length - 1];
  return moving.suit === top.suit && RANK_VALUE[moving.rank] === RANK_VALUE[top.rank] + 1;
}

function isWin(foundations) {
  return SUITS.every((s) => foundations[s].length === 13);
}

// ---------------------------------------------------------------
// Mount
// ---------------------------------------------------------------

export function mount(container, { mode = "single" } = {}) {
  const settings = { ...defaultSettings, ...State.getGameSettings(id, defaultSettings) };

  container.classList.add("table-surface");
  container.innerHTML = "";
  container.style.setProperty("--card-w", "44px");
  container.style.setProperty("--card-h", "62px");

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
  let tableau = []; // [ [cards bottom..top] x7 ]
  let foundations = {}; // suit -> [cards low..high]
  let stock = [];
  let waste = [];
  let redealsUsed = 0;
  let moves = 0;
  let score = 0;
  let startTime = Date.now();
  let selected = null; // { column, index } | { source: "waste" } | { source: "foundation", suit }
  let won = false;
  const cardEls = new Map();
  let tickInterval = null;

  // ---------------- chrome ----------------

  let cardZoneEl, statsEl, newGameBtn, autoBtn;

  function buildChrome() {
    container.innerHTML = `
      <div class="stats-bar" data-el="stats"></div>
      <div class="card-zone" data-el="card-zone" style="height:600px;"></div>
      <div class="table-actions">
        <button class="btn btn--ghost" data-el="new-game">New Game</button>
        <button class="btn" data-el="auto">Auto Move</button>
      </div>
    `;
    statsEl = container.querySelector('[data-el="stats"]');
    cardZoneEl = container.querySelector('[data-el="card-zone"]');
    newGameBtn = container.querySelector('[data-el="new-game"]');
    autoBtn = container.querySelector('[data-el="auto"]');

    newGameBtn.addEventListener("click", () => startNewGame());
    autoBtn.addEventListener("click", () => autoMovePass());

    cardZoneEl.addEventListener("click", onZoneClick);
    cardZoneEl.addEventListener("pointerdown", onPointerDown);
    cardZoneEl.addEventListener("pointermove", onPointerMove);
    cardZoneEl.addEventListener("pointerup", onPointerUp);
  }

  function updateStats() {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
    const ss = String(elapsed % 60).padStart(2, "0");
    statsEl.textContent = `Score: ${score}   Moves: ${moves}   Time: ${mm}:${ss}`;
  }

  // ---------------- layout ----------------

  function zoneRect() {
    return cardZoneEl.getBoundingClientRect();
  }

  const CARD_W = 44;
  const CARD_H = 62;
  const GAP = 5;

  function topRowY() {
    return 4;
  }

  function stockPos() {
    return { x: 4, y: topRowY() };
  }

  function wastePos(offsetIndex = 0) {
    return { x: 4 + CARD_W + GAP + offsetIndex * 14, y: topRowY() };
  }

  function foundationPos(suitIndex) {
    const { width } = zoneRect();
    const rightEdge = width - 4;
    const startX = rightEdge - 4 * CARD_W - 3 * GAP;
    return { x: startX + suitIndex * (CARD_W + GAP), y: topRowY() };
  }

  function tableauStartY() {
    return topRowY() + CARD_H + 16;
  }

  function tableauColX(col) {
    const { width } = zoneRect();
    const totalW = 7 * CARD_W + 6 * GAP;
    const startX = (width - totalW) / 2;
    return startX + col * (CARD_W + GAP);
  }

  function tableauCardPos(col, index) {
    const count = tableau[col].length;
    const { height } = zoneRect();
    const available = height - tableauStartY() - CARD_H;
    const perCardOffset = count > 1 ? Math.min(22, Math.max(14, available / count)) : 0;
    return { x: tableauColX(col), y: tableauStartY() + index * perCardOffset };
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
    cardZoneEl.appendChild(el);
    cardEls.set(card.uid, el);
    return el;
  }

  function placeInstant(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transition = "none";
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.style.zIndex = String(Math.round(pos.y));
    el.classList.toggle("card--flipped", !!faceUp);
    void el.offsetWidth;
    el.style.transition = "";
  }

  function moveTo(card, pos, faceUp) {
    const el = cardEls.get(card.uid) || buildCardEl(card);
    el.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    el.style.zIndex = String(Math.round(pos.y));
    if (faceUp !== undefined) el.classList.toggle("card--flipped", faceUp);
  }

  function removeCardEl(card) {
    const el = cardEls.get(card.uid);
    if (el) {
      el.remove();
      cardEls.delete(card.uid);
    }
  }

  // ---------------- layout render (positions only, no animation) --------

  function layoutAll(animate) {
    const place = animate ? moveTo : placeInstant;

    // Stock: show a single back-card if any remain.
    for (const el of cardZoneEl.querySelectorAll('[data-slot="stock"]')) el.remove();
    if (stock.length > 0) {
      const slot = document.createElement("div");
      slot.className = "pile-slot";
      slot.dataset.slot = "stock";
      slot.style.left = `${stockPos().x}px`;
      slot.style.top = `${stockPos().y}px`;
      slot.style.width = `${CARD_W}px`;
      slot.style.height = `${CARD_H}px`;
      cardZoneEl.appendChild(slot);
      placeInstant(stock[stock.length - 1], stockPos(), false);
    }

    // Waste: fan the last up-to-3 cards, only the last is interactive.
    const fanCount = Math.min(waste.length, 3);
    waste.forEach((card, i) => {
      const distFromTop = waste.length - 1 - i;
      if (distFromTop >= fanCount) {
        removeCardEl(card); // off-fan waste cards aren't shown (still tracked in data)
        return;
      }
      place(card, wastePos(fanCount - 1 - distFromTop), true);
    });

    // Foundations
    for (const el of cardZoneEl.querySelectorAll('[data-slot^="f-"]')) el.remove();
    SUITS.forEach((suit, i) => {
      const pile = foundations[suit];
      const pos = foundationPos(i);
      if (pile.length === 0) {
        const slot = document.createElement("div");
        slot.className = "pile-slot";
        slot.dataset.slot = `f-${suit}`;
        slot.style.left = `${pos.x}px`;
        slot.style.top = `${pos.y}px`;
        slot.style.width = `${CARD_W}px`;
        slot.style.height = `${CARD_H}px`;
        cardZoneEl.appendChild(slot);
      } else {
        place(pile[pile.length - 1], pos, true);
        for (const c of pile.slice(0, -1)) removeCardEl(c);
      }
    });

    // Tableau
    tableau.forEach((col, colIndex) => {
      if (col.length === 0) {
        const existing = cardZoneEl.querySelector(`[data-slot="t-${colIndex}"]`);
        if (!existing) {
          const slot = document.createElement("div");
          slot.className = "pile-slot";
          slot.dataset.slot = `t-${colIndex}`;
          slot.style.left = `${tableauColX(colIndex)}px`;
          slot.style.top = `${tableauStartY()}px`;
          slot.style.width = `${CARD_W}px`;
          slot.style.height = `${CARD_H}px`;
          cardZoneEl.appendChild(slot);
        }
      } else {
        const el = cardZoneEl.querySelector(`[data-slot="t-${colIndex}"]`);
        if (el) el.remove();
        col.forEach((card, i) => {
          place(card, tableauCardPos(colIndex, i), card.faceUp);
        });
      }
    });

    renderSelectionHighlight();
  }

  function renderSelectionHighlight() {
    for (const el of cardEls.values()) el.classList.remove("card--selected");
    if (!selected) return;
    const group = selectedGroupCards();
    for (const c of group) {
      const el = cardEls.get(c.uid);
      if (el) el.classList.add("card--selected");
    }
  }

  function selectedGroupCards() {
    if (!selected) return [];
    if (selected.source === "waste") return waste.length ? [waste[waste.length - 1]] : [];
    if (selected.source === "foundation") {
      const pile = foundations[selected.suit];
      return pile.length ? [pile[pile.length - 1]] : [];
    }
    return tableau[selected.column].slice(selected.index);
  }

  // ---------------- setup ----------------

  function startNewGame() {
    won = false;
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    cardZoneEl.querySelectorAll(".pile-slot").forEach((el) => el.remove());

    const deck = shuffle(createDeck());
    tableau = Array.from({ length: 7 }, () => []);
    foundations = Object.fromEntries(SUITS.map((s) => [s, []]));
    waste = [];
    redealsUsed = 0;
    moves = 0;
    score = 0;
    selected = null;
    startTime = Date.now();

    for (let col = 0; col < 7; col++) {
      for (let i = 0; i <= col; i++) {
        const card = deck.pop();
        card.faceUp = i === col;
        tableau[col].push(card);
      }
    }
    stock = deck; // remaining 24 cards, all face down

    // Deal animation: everything starts stacked at the stock position,
    // then flies out to its tableau slot.
    const sp = stockPos();
    for (const col of tableau) for (const c of col) placeInstant(c, sp, false);
    for (const c of stock) placeInstant(c, sp, false);

    let delay = 100;
    for (let i = 0; i < 7; i++) {
      for (let col = i; col < 7; col++) {
        const card = tableau[col][i];
        later(() => {
          Audio.sfx("deal");
          moveTo(card, tableauCardPos(col, i), card.faceUp);
          if (card.faceUp) later(() => Audio.sfx("flip"), 150);
        }, delay);
        delay += 60;
      }
    }

    later(() => {
      layoutAll(false);
      updateStats();
      if (!tickInterval) tickInterval = setInterval(() => !destroyed && updateStats(), 1000);
    }, delay + 200);
  }

  // ---------------- interactions ----------------

  function onZoneClick(e) {
    if (won) return;
    const stockSlot = e.target.closest('[data-slot="stock"]');
    if (stockSlot || (e.target.closest(".card") && stock.length && stock[stock.length - 1] === cardFromEl(e.target.closest(".card")))) {
      drawFromStock();
      return;
    }
    if (stock.length === 0 && isNear(e, stockPos())) {
      recycleWaste();
      return;
    }

    const cardEl = e.target.closest(".card");
    const clickedCard = cardEl ? cardFromEl(cardEl) : null;

    if (settings.inputMethod === "drag") return; // drag mode handles moves via pointer events

    if (clickedCard) {
      handleTapOnCard(clickedCard);
      return;
    }

    // Tapped an empty slot
    const slotEl = e.target.closest(".pile-slot");
    if (slotEl && selected) {
      attemptMoveToSlot(slotEl.dataset.slot);
    }
  }

  function cardFromEl(el) {
    if (!el) return null;
    const uid = Number(el.dataset.uid);
    for (const col of tableau) for (const c of col) if (c.uid === uid) return c;
    if (waste.length && waste[waste.length - 1].uid === uid) return waste[waste.length - 1];
    for (const s of SUITS) {
      const pile = foundations[s];
      if (pile.length && pile[pile.length - 1].uid === uid) return pile[pile.length - 1];
    }
    if (stock.length && stock[stock.length - 1].uid === uid) return stock[stock.length - 1];
    return null;
  }

  function locate(card) {
    for (let col = 0; col < 7; col++) {
      const idx = tableau[col].findIndex((c) => c.uid === card.uid);
      if (idx !== -1) return { type: "tableau", column: col, index: idx };
    }
    if (waste.length && waste[waste.length - 1].uid === card.uid) return { type: "waste" };
    for (const s of SUITS) {
      const pile = foundations[s];
      if (pile.length && pile[pile.length - 1].uid === card.uid) return { type: "foundation", suit: s };
    }
    if (stock.length && stock[stock.length - 1].uid === card.uid) return { type: "stock" };
    return null;
  }

  function isNear(e, pos) {
    const r = zoneRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    return x > pos.x - 6 && x < pos.x + CARD_W + 6 && y > pos.y - 6 && y < pos.y + CARD_H + 6;
  }

  function handleTapOnCard(card) {
    const loc = locate(card);
    if (!loc) return;
    if (loc.type === "stock") return; // handled separately by onZoneClick

    if (!selected) {
      if (loc.type === "tableau" && !card.faceUp) return; // can't pick a face-down card
      selected = loc.type === "tableau" ? { column: loc.column, index: loc.index } : loc.type === "waste" ? { source: "waste" } : { source: "foundation", suit: loc.suit };
      renderSelectionHighlight();
      return;
    }

    // Tapping the already-selected card deselects it.
    const sameCard = selectedGroupCards().some((c) => c.uid === card.uid);
    if (sameCard) {
      selected = null;
      renderSelectionHighlight();
      return;
    }

    // Otherwise, treat this card's pile as the destination.
    if (loc.type === "tableau") {
      attemptMoveToSlot(`t-${loc.column}`);
    } else if (loc.type === "foundation") {
      attemptMoveToSlot(`f-${loc.suit}`);
    } else {
      selected = null;
      renderSelectionHighlight();
    }
  }

  function attemptMoveToSlot(slotKey) {
    if (!selected) return;
    const group = selectedGroupCards();
    if (group.length === 0) {
      selected = null;
      return;
    }
    const moving = group[0];

    if (slotKey.startsWith("f-")) {
      const suit = slotKey.slice(2);
      if (group.length === 1 && moving.suit === suit && canPlaceFoundation(foundations[suit], moving)) {
        executeMove(selected, { type: "foundation", suit });
      }
    } else if (slotKey.startsWith("t-")) {
      const col = Number(slotKey.slice(2));
      const targetTop = tableau[col][tableau[col].length - 1] || null;
      if (canStackOnTableau(targetTop, moving)) {
        executeMove(selected, { type: "tableau", column: col });
      }
    }
    selected = null;
    renderSelectionHighlight();
  }

  function removeFromSource(source) {
    if (source.source === "waste") return [waste.pop()];
    if (source.source === "foundation") return [foundations[source.suit].pop()];
    return tableau[source.column].splice(source.index);
  }

  function executeMove(source, dest) {
    const isTableauSource = !source.source;
    const sourceColumn = isTableauSource ? source.column : null;
    const cards = removeFromSource(source);

    if (isTableauSource && tableau[sourceColumn].length > 0) {
      const revealedCard = tableau[sourceColumn][tableau[sourceColumn].length - 1];
      if (!revealedCard.faceUp) {
        revealedCard.faceUp = true;
        score += 5;
      }
    }

    if (dest.type === "foundation") {
      foundations[dest.suit].push(...cards);
      score += 10;
      Audio.sfx("flip");
    } else {
      tableau[dest.column].push(...cards);
      score += source.source === "waste" ? 5 : 0;
      Audio.sfx("deal");
    }
    moves++;

    const targetPos = dest.type === "foundation" ? foundationPos(SUITS.indexOf(dest.suit)) : null;
    cards.forEach((c, i) => {
      const pos = dest.type === "foundation" ? targetPos : tableauCardPos(dest.column, tableau[dest.column].length - cards.length + i);
      moveTo(c, pos, true);
    });

    later(() => {
      layoutAll(true);
      updateStats();
      checkWin();
    }, 200);
  }

  function drawFromStock() {
    if (stock.length === 0) return;
    const count = Math.min(settings.drawCount, stock.length);
    for (let i = 0; i < count; i++) {
      const card = stock.pop();
      card.faceUp = true;
      waste.push(card);
    }
    Audio.sfx("flip");
    layoutAll(true);
    updateStats();
  }

  function recycleWaste() {
    if (stock.length > 0 || waste.length === 0) return;
    if (settings.redealLimit > 0 && redealsUsed >= settings.redealLimit) return;
    redealsUsed++;
    stock = waste.reverse();
    for (const c of stock) c.faceUp = false;
    waste = [];
    Audio.sfx("shuffle");
    layoutAll(true);
    updateStats();
  }

  function autoMovePass() {
    let movedAny = false;
    const candidates = [];
    if (waste.length) candidates.push({ source: "waste" });
    tableau.forEach((col, i) => {
      if (col.length && col[col.length - 1].faceUp) candidates.push({ column: i, index: col.length - 1 });
    });

    for (const source of candidates) {
      const group = source.source === "waste" ? (waste.length ? [waste[waste.length - 1]] : []) : tableau[source.column].slice(source.index);
      const card = group[0];
      if (!card) continue;
      if (canPlaceFoundation(foundations[card.suit], card)) {
        executeMove(source, { type: "foundation", suit: card.suit });
        movedAny = true;
        break; // one move per pass keeps it visually followable
      }
    }
    if (!movedAny) Audio.sfx("flip");
  }

  // ---------------- drag & drop ----------------

  let dragState = null;

  function onPointerDown(e) {
    if (settings.inputMethod !== "drag" || won) return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const card = cardFromEl(cardEl);
    if (!card) return;
    const loc = locate(card);
    if (!loc || loc.type === "stock") return;
    if (loc.type === "tableau" && !card.faceUp) return;

    const source = loc.type === "tableau" ? { column: loc.column, index: loc.index } : loc.type === "waste" ? { source: "waste" } : { source: "foundation", suit: loc.suit };
    const groupCards = loc.type === "tableau" ? tableau[loc.column].slice(loc.index) : [card];
    const els = groupCards.map((c) => cardEls.get(c.uid)).filter(Boolean);
    els.forEach((el) => {
      el.style.transition = "none";
      el.style.pointerEvents = "none";
    });

    dragState = { source, groupCards, els, startX: e.clientX, startY: e.clientY };
  }

  function onPointerMove(e) {
    if (!dragState) return;
    const dx = e.clientX - dragState.startX;
    const dy = e.clientY - dragState.startY;
    dragState.els.forEach((el) => {
      if (!el.dataset.baseTransform) el.dataset.baseTransform = el.style.transform;
      el.style.transform = `${el.dataset.baseTransform} translate(${dx}px, ${dy}px)`;
    });
  }

  function onPointerUp(e) {
    if (!dragState) return;
    const { source, groupCards, els } = dragState;

    // Must check what's under the cursor BEFORE restoring pointer-events,
    // otherwise the dragged card (sitting right on top of the drop target)
    // becomes hit-testable again and elementFromPoint finds itself instead
    // of the pile underneath it.
    const dropEl = document.elementFromPoint(e.clientX, e.clientY);
    const slotEl = dropEl?.closest?.(".pile-slot, .card");

    els.forEach((el) => {
      el.style.transition = "";
      el.style.pointerEvents = "";
      delete el.dataset.baseTransform;
    });

    let handled = false;

    if (slotEl) {
      const targetCard = slotEl.classList.contains("card") ? cardFromEl(slotEl) : null;
      const targetLoc = targetCard ? locate(targetCard) : null;
      const moving = groupCards[0];
      const slotKey = slotEl.dataset?.slot;

      if ((slotKey && slotKey.startsWith("f-")) || targetLoc?.type === "foundation") {
        const suit = slotKey ? slotKey.slice(2) : targetLoc.suit;
        if (groupCards.length === 1 && moving.suit === suit && canPlaceFoundation(foundations[suit], moving)) {
          executeMove(source, { type: "foundation", suit });
          handled = true;
        }
      } else if ((slotKey && slotKey.startsWith("t-")) || targetLoc?.type === "tableau") {
        const col = slotKey ? Number(slotKey.slice(2)) : targetLoc.column;
        const targetTop = tableau[col][tableau[col].length - 1] || null;
        if (canStackOnTableau(targetTop, moving)) {
          executeMove(source, { type: "tableau", column: col });
          handled = true;
        }
      }
    }

    dragState = null;
    if (!handled) layoutAll(true); // snap back
  }

  // ---------------- win ----------------

  function checkWin() {
    if (!isWin(foundations)) return;
    won = true;
    if (score > State.getHighestScore(id)) State.recordScore(id, score);
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    const mm = String(Math.floor(elapsed / 60)).padStart(2, "0");
    const ss = String(elapsed % 60).padStart(2, "0");

    Audio.sfx("win");
    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">You Won!</h2>
        <div class="end-card__stats">
          <div>Score: ${score} Points</div>
          <div>Moves: ${moves}</div>
          <div>Time: ${mm}:${ss}</div>
          <div class="divider"></div>
          <div class="highlight">Highest Score: ${State.getHighestScore(id)} Points</div>
        </div>
        <div class="end-card__actions">
          <button class="btn" data-ce="primary">Play Again</button>
          <button class="btn btn--ghost" data-action="nav" data-screen="main-menu" data-mode="${mode}">Return To Menu</button>
        </div>
      </div>
    `;
    overlay.querySelector('[data-ce="primary"]').addEventListener("click", () => {
      overlay.remove();
      startNewGame();
    });
    container.appendChild(overlay);
  }

  // ---------------- boot ----------------

  // ---------------- boot ----------------

  buildChrome();
  startNewGame();

  return {
    unmount() {
      destroyed = true;
      for (const t of timers) clearTimeout(t);
      if (tickInterval) clearInterval(tickInterval);
    },
  };
}
