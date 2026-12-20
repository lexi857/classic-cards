// Classic Cards — games/euchre.js
// Euchre: 4 players in fixed partnerships (You + Top vs. Left + Right),
// a 24-card deck (9 through Ace), and trump chosen fresh every hand
// through two rounds of bidding. The Jack of trump (right bower) and
// the Jack of the same-colour suit (left bower — which counts as
// trump, not as its printed suit) are the two highest cards. Seating,
// turn order, and layout match Hearts and Spades.

import { createDeck, shuffle, SUIT_SYMBOL } from "../core/deck.js";
import { POKER_RANK_VALUE as RANK } from "../core/poker-hand.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "euchre";
export const name = "Euchre";

const ORDER = ["you", "left", "top", "right"];
const LABELS = { you: "You", left: "Left", top: "Top", right: "Right" };
const TEAM_OF = { you: "teamA", top: "teamA", left: "teamB", right: "teamB" };
const PARTNER_OF = { you: "top", top: "you", left: "right", right: "left" };
const TEAM_LABEL = { teamA: "You & Top", teamB: "Left & Right" };
const SUITS = ["spades", "hearts", "clubs", "diamonds"];
const SUIT_NAME = { spades: "Spades", hearts: "Hearts", clubs: "Clubs", diamonds: "Diamonds" };
const SAME_COLOR = { spades: "clubs", clubs: "spades", hearts: "diamonds", diamonds: "hearts" };
const EUCHRE_RANKS = ["9", "10", "J", "Q", "K", "A"];

export const defaultSettings = {
  aiDifficulty: "medium",
  targetScore: 10,
  allowAlone: true,
  stickTheDealer: false,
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
        <span class="setting-row__label">Play To</span>
        <select class="btn btn--small" data-game-setting="targetScore" data-game="${id}">
          ${[5, 10].map((n) => `<option value="${n}" ${s.targetScore === n ? "selected" : ""}>${n} Points</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Going Alone (Official)</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="allowAlone" data-game="${id}" ${s.allowAlone ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: Stick the Dealer</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="stickTheDealer" data-game="${id}" ${s.stickTheDealer ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. You and Top are partners against Left and Right. 24-card deck, 5 cards each. In the first round of bidding anyone may "order up" the turned-up card's suit as trump; if everyone passes, the second round lets anyone name a different suit; if everyone passes again, the hand is thrown in. The Jack of trump (right bower) and the other Jack of the same colour (left bower) are the two highest trump. The making team scores 1 for 3 or 4 tricks, 2 for all 5; going alone and taking all 5 scores 4. If the makers take fewer than 3 tricks they're "euchred" and the defenders score 2.</p>
  `;
}

// ---------------------------------------------------------------
// Pure rules logic (unit-tested independently of the DOM)
// ---------------------------------------------------------------

function isRightBower(c, trump) {
  return c.rank === "J" && c.suit === trump;
}
function isLeftBower(c, trump) {
  return c.rank === "J" && c.suit === SAME_COLOR[trump];
}
function effectiveSuit(c, trump) {
  return isLeftBower(c, trump) ? trump : c.suit;
}
function cardPower(c, trump, ledSuit) {
  if (isRightBower(c, trump)) return 100;
  if (isLeftBower(c, trump)) return 99;
  if (c.suit === trump) return 80 + RANK[c.rank];
  if (c.suit === ledSuit) return RANK[c.rank];
  return 0;
}
function legalPlays(hand, ledSuit, trump) {
  if (!ledSuit) return hand;
  const follow = hand.filter((c) => effectiveSuit(c, trump) === ledSuit);
  return follow.length ? follow : hand;
}
function trickWinner(plays, ledSuit, trump) {
  let best = plays[0];
  for (const p of plays) {
    if (cardPower(p.card, trump, ledSuit) > cardPower(best.card, trump, ledSuit)) best = p;
  }
  return best.player;
}
function scoreHand({ makerTeam, alone, tricks }) {
  const other = makerTeam === "teamA" ? "teamB" : "teamA";
  const makerTricks = tricks[makerTeam];
  if (makerTricks >= 3) {
    return { team: makerTeam, points: makerTricks === 5 ? (alone ? 4 : 2) : 1, euchred: false };
  }
  return { team: other, points: 2, euchred: true };
}

// ---------------------------------------------------------------
// AI heuristics — each bot sees only its own hand plus the public
// turned-up card and the cards on the table.
// ---------------------------------------------------------------

function trumpStrength(hand, trump) {
  let s = 0;
  for (const c of hand) {
    if (isRightBower(c, trump)) s += 3;
    else if (isLeftBower(c, trump)) s += 2.5;
    else if (c.suit === trump) s += { A: 2, K: 1.5, Q: 1, 10: 0.6, 9: 0.4 }[c.rank] ?? 0;
    else if (c.rank === "A") s += 1;
  }
  return s;
}

function aiChoosePlay(legal, { trick, ledSuit, trump, isLeading, partner, makerIsMine }, difficulty) {
  if (legal.length === 1) return legal[0];
  const randomness = { easy: 0.3, medium: 0.12, hard: 0.03 }[difficulty] ?? 0.12;
  if (chance(randomness)) return legal[Math.floor(Math.random() * legal.length)];

  const ownPower = (c) => cardPower(c, trump, effectiveSuit(c, trump));
  const byOwn = (a, b) => ownPower(a) - ownPower(b) || RANK[a.rank] - RANK[b.rank];

  if (isLeading) {
    const trumps = legal.filter((c) => effectiveSuit(c, trump) === trump);
    if (makerIsMine && trumps.length > 0) return [...trumps].sort(byOwn).reverse()[0];
    const offAces = legal.filter((c) => c.rank === "A" && effectiveSuit(c, trump) !== trump);
    if (offAces.length > 0) return offAces[0];
    const nonTrump = legal.filter((c) => effectiveSuit(c, trump) !== trump);
    return [...(nonTrump.length > 0 ? nonTrump : legal)].sort(byOwn)[0];
  }

  const power = (c) => cardPower(c, trump, ledSuit);
  const byPower = (a, b) => power(a) - power(b) || RANK[a.rank] - RANK[b.rank];
  const bestPower = Math.max(...trick.map((p) => power(p.card)));
  const partnerWinning = trickWinner(trick, ledSuit, trump) === partner;
  const lowest = [...legal].sort(byPower)[0];
  if (partnerWinning) return lowest;
  const winners = legal.filter((c) => power(c) > bestPower);
  if (winners.length > 0) return [...winners].sort(byPower)[0];
  return lowest;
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
  let session = { teamA: 0, teamB: 0 };
  let dealer = "right"; // first dealer is Right, so you (clockwise from Right) bid first? no: Left bids first when You deal; start with You dealing.
  dealer = "you";
  let R = null;
  let discardSel = null;
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, scoreEl, actionsEl, tableZoneEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="score" style="position:absolute; left:0; width:100%; top:42px;"></div>
      <div class="card-zone" data-el="table-zone" style="height:420px; position:absolute; left:0; top:56px; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; bottom:120px; padding:0 12px; box-sizing:border-box; flex-wrap:wrap;" hidden></div>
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
    const tail = R && R.trump ? `   Trump: ${SUIT_SYMBOL[R.trump]}` : R ? `   Dealer: ${LABELS[dealer]}` : "";
    scoreEl.textContent = `${TEAM_LABEL.teamA}: ${session.teamA}   ${TEAM_LABEL.teamB}: ${session.teamB}${tail}`;
  }

  // ---------------- layout ----------------

  function rect() {
    return container.getBoundingClientRect();
  }
  function fanPositions(count, y, spread) {
    const { width } = rect();
    const cardW = 46;
    const spacing = Math.min(spread, Math.max(14, (width * 0.85) / Math.max(count - 1, 1)));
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
    return rect().width - 50;
  }
  function centerPos(player) {
    const { width, height } = rect();
    const cx = width / 2 - 23;
    const cy = height / 2 - 45;
    const offset = 56;
    if (player === "you") return { x: cx, y: cy + offset };
    if (player === "top") return { x: cx, y: cy - offset };
    if (player === "left") return { x: cx - offset, y: cy };
    return { x: cx + offset, y: cy };
  }
  function deckPos() {
    const { width, height } = rect();
    return { x: width / 2 - 23, y: height / 2 - 45 };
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

  function handLayout(player, count) {
    if (player === "you") return fanPositions(count, youY(), 38);
    if (player === "top") return fanPositions(count, topY(), 28);
    if (player === "left") return stackPositions(count, leftX(), 20);
    return stackPositions(count, rightX(), 20);
  }
  function renderHand(player) {
    const hand = R.hands[player];
    const positions = handLayout(player, hand.length);
    hand.forEach((card, i) => {
      const pos = { ...positions[i] };
      if (player === "you" && discardSel === card.uid) pos.y -= 14;
      moveTo(card, pos, player === "you");
    });
  }
  function renderAllHands() {
    for (const p of ORDER) renderHand(p);
  }

  // ---------------- deal ----------------

  function clockwiseFrom(player) {
    const idx = ORDER.indexOf(player);
    return [0, 1, 2, 3].map((i) => ORDER[(idx + i) % 4]);
  }
  function nextPlayer(player) {
    return ORDER[(ORDER.indexOf(player) + 1) % 4];
  }

  function startHand() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
    discardSel = null;
    actionsEl.hidden = true;

    const deck = shuffle(createDeck().filter((c) => EUCHRE_RANKS.includes(c.rank)));
    R = {
      hands: { you: deck.splice(0, 5), left: deck.splice(0, 5), top: deck.splice(0, 5), right: deck.splice(0, 5) },
      upCard: deck.pop(),
      trump: null,
      maker: null,
      alone: false,
      sittingOut: null,
      phase: "dealing",
      round: 1,
      bidOrder: [],
      bidIndex: 0,
      aloneToggle: false,
      teamTricks: { teamA: 0, teamB: 0 },
      tricksPlayed: 0,
      trick: [],
      ledSuit: null,
      leader: null,
      turnQueue: [],
      over: false,
    };

    const dp = deckPos();
    for (const p of ORDER) for (const c of R.hands[p]) placeInstant(c, dp, false);
    placeInstant(R.upCard, dp, false);

    setStatus("Dealing\u2026");
    updateScoreboard();

    let delay = 60;
    for (let i = 0; i < 5; i++) {
      for (const p of ORDER) {
        const card = R.hands[p][i];
        later(() => {
          Audio.sfx("deal");
          moveTo(card, handLayout(p, 5)[i], p === "you");
        }, delay);
        delay += 45;
      }
    }
    later(() => {
      Audio.sfx("flip");
      moveTo(R.upCard, deckPos(), true);
    }, delay + 150);
    later(() => startBidding(), delay + 700);
  }

  // ---------------- bidding ----------------

  function startBidding() {
    R.phase = "bidding";
    R.bidOrder = clockwiseFrom(nextPlayer(dealer));
    R.round = 1;
    R.bidIndex = 0;
    advanceBid();
  }

  function advanceBid() {
    if (destroyed) return;
    if (R.bidIndex >= 4) {
      if (R.round === 1) {
        R.round = 2;
        R.bidIndex = 0;
        moveTo(R.upCard, deckPos(), false);
        setStatus("Everyone passed \u2014 second round: name trump.");
        return later(() => advanceBid(), 900);
      }
      return throwIn();
    }
    const player = R.bidOrder[R.bidIndex];
    if (player === "you") {
      showBidPrompt();
    } else {
      setStatus(`${LABELS[player]} is deciding\u2026`);
      later(() => {
        applyBid(player, aiBidDecision(player));
      }, 700 + Math.random() * 500);
    }
  }

  function wantsAlone(s) {
    if (!settings.allowAlone) return false;
    const need = { easy: 99, medium: 9, hard: 8.5 }[settings.aiDifficulty] ?? 9;
    return s >= need && chance(0.6);
  }

  function aiBidDecision(player) {
    const hand = R.hands[player];
    const th = { easy: 6.5, medium: 5.5, hard: 5 }[settings.aiDifficulty] ?? 5.5;
    if (R.round === 1) {
      let s;
      if (player === dealer) {
        s = trumpStrength([...hand, R.upCard], R.upCard.suit) - 0.5;
      } else {
        const bonus = TEAM_OF[dealer] === TEAM_OF[player] ? 0.8 : -0.8;
        s = trumpStrength(hand, R.upCard.suit) + bonus;
      }
      if (s >= th) return { type: "order", alone: wantsAlone(s) };
      return { type: "pass" };
    }
    let best = null;
    let bestS = -1;
    for (const suit of SUITS) {
      if (suit === R.upCard.suit) continue;
      const s = trumpStrength(hand, suit);
      if (s > bestS) {
        bestS = s;
        best = suit;
      }
    }
    const forced = settings.stickTheDealer && player === dealer;
    if (bestS >= th - 0.5 || forced) return { type: "name", suit: best, alone: wantsAlone(bestS) };
    return { type: "pass" };
  }

  function showBidPrompt() {
    const forced = R.round === 2 && settings.stickTheDealer && dealer === "you";
    actionsEl.hidden = false;
    if (R.round === 1) {
      setStatus(`Order up ${SUIT_SYMBOL[R.upCard.suit]} as trump?`);
      actionsEl.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; gap:6px; justify-content:center; width:100%;">
          <button class="btn btn--small" data-bid="order">Order Up</button>
          ${settings.allowAlone ? '<button class="btn btn--small" data-bid="order-alone">Order Up Alone</button>' : ""}
          <button class="btn btn--ghost btn--small" data-bid="pass">Pass</button>
        </div>`;
    } else {
      setStatus(forced ? "You're the dealer \u2014 you must name trump." : "Name trump, or pass.");
      const suitButtons = SUITS.filter((s) => s !== R.upCard.suit)
        .map((s) => `<button class="btn btn--small" data-bid="name:${s}">${SUIT_SYMBOL[s]} ${SUIT_NAME[s]}</button>`)
        .join("");
      actionsEl.innerHTML = `
        <div style="display:flex; flex-wrap:wrap; gap:6px; justify-content:center; width:100%;">
          ${suitButtons}
          ${settings.allowAlone ? `<button class="btn btn--ghost btn--small" data-bid="toggle-alone">Alone: ${R.aloneToggle ? "On" : "Off"}</button>` : ""}
          ${forced ? "" : '<button class="btn btn--ghost btn--small" data-bid="pass">Pass</button>'}
        </div>`;
    }
    actionsEl.querySelectorAll("[data-bid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.bid;
        if (v === "toggle-alone") {
          R.aloneToggle = !R.aloneToggle;
          return showBidPrompt();
        }
        actionsEl.hidden = true;
        if (v === "pass") return applyBid("you", { type: "pass" });
        if (v === "order") return applyBid("you", { type: "order", alone: false });
        if (v === "order-alone") return applyBid("you", { type: "order", alone: true });
        if (v.startsWith("name:")) return applyBid("you", { type: "name", suit: v.slice(5), alone: R.aloneToggle });
      });
    });
  }

  function applyBid(player, decision) {
    if (destroyed || R.over) return;
    const who = LABELS[player];
    if (decision.type === "pass") {
      setStatus(`${who} ${player === "you" ? "pass" : "passes"}.`);
      R.bidIndex++;
      return later(() => advanceBid(), 700);
    }

    R.maker = player;
    R.alone = !!decision.alone;
    R.sittingOut = R.alone ? PARTNER_OF[player] : null;
    R.trump = decision.type === "order" ? R.upCard.suit : decision.suit;
    updateScoreboard();
    const aloneText = R.alone ? (player === "you" ? " and go alone" : " and goes alone") : "";
    setStatus(
      decision.type === "order"
        ? `${who} ${player === "you" ? "order" : "orders"} it up${aloneText}! Trump: ${SUIT_SYMBOL[R.trump]}`
        : `${who} ${player === "you" ? "name" : "names"} ${SUIT_SYMBOL[R.trump]}${aloneText}.`
    );

    if (decision.type === "order") {
      later(() => dealerPicksUp(), 900);
    } else {
      removeCardEl(R.upCard);
      later(() => beginPlay(), 900);
    }
  }

  function dealerPicksUp() {
    R.hands[dealer].push(R.upCard);
    renderHand(dealer);
    R.phase = "discard";
    if (dealer === "you") {
      setStatus("You pick up the card \u2014 choose one to discard.");
      showDiscardPrompt();
    } else {
      setStatus(`${LABELS[dealer]} picks it up and discards.`);
      later(() => {
        const hand = R.hands[dealer];
        const key = (c) => (effectiveSuit(c, R.trump) === R.trump ? 100 : 0) + RANK[c.rank];
        const worst = [...hand].sort((a, b) => key(a) - key(b))[0];
        R.hands[dealer] = hand.filter((c) => c.uid !== worst.uid);
        removeCardEl(worst);
        renderHand(dealer);
        later(() => beginPlay(), 700);
      }, 1100);
    }
  }

  function showDiscardPrompt() {
    actionsEl.hidden = false;
    actionsEl.innerHTML = `<button class="btn" data-act="discard" ${discardSel ? "" : "disabled"}>Discard Selected</button>`;
    actionsEl.querySelector("[data-act]").addEventListener("click", () => {
      if (!discardSel) return;
      const card = R.hands.you.find((c) => c.uid === discardSel);
      R.hands.you = R.hands.you.filter((c) => c.uid !== discardSel);
      removeCardEl(card);
      discardSel = null;
      actionsEl.hidden = true;
      R.phase = "play-pending";
      setStatus("Discarded. Here we go\u2026");
      renderHand("you");
      later(() => beginPlay(), 600);
    });
  }

  function throwIn() {
    setStatus("Everyone passed \u2014 hand thrown in.");
    removeCardEl(R.upCard);
    dealer = nextPlayer(dealer);
    later(() => startHand(), 1500);
  }

  // ---------------- trick play ----------------

  function beginPlay() {
    R.phase = "play";
    R.leader = nextPlayer(dealer);
    updateScoreboard();
    if (R.sittingOut === "you") setStatus("Your partner is going alone \u2014 you sit this hand out.");
    later(() => startTrick(), R.sittingOut === "you" ? 1400 : 100);
  }

  function startTrick() {
    R.trick = [];
    R.ledSuit = null;
    R.turnQueue = clockwiseFrom(R.leader).filter((p) => p !== R.sittingOut);
    advanceTrickTurn();
  }

  function advanceTrickTurn() {
    if (destroyed || R.over) return;
    if (R.trick.length === R.turnQueue.length) return later(() => finishTrick(), 800);

    const player = R.turnQueue[R.trick.length];
    const isLeading = R.trick.length === 0;
    const legal = legalPlays(R.hands[player], R.ledSuit, R.trump);

    if (player === "you") {
      setStatus(isLeading ? "Your Lead" : "Your Turn");
      highlightLegal(legal);
      actionsEl.hidden = true;
    } else {
      setStatus(isLeading ? `${LABELS[player]} Leads` : `${LABELS[player]}'s Turn`);
      clearHighlight();
      later(() => {
        const card = aiChoosePlay(
          legal,
          {
            trick: R.trick,
            ledSuit: R.ledSuit,
            trump: R.trump,
            isLeading,
            partner: PARTNER_OF[player],
            makerIsMine: TEAM_OF[player] === TEAM_OF[R.maker],
          },
          settings.aiDifficulty
        );
        playCard(player, card);
      }, 600 + Math.random() * 500);
    }
  }

  function highlightLegal(legal) {
    const legalUids = new Set(legal.map((c) => c.uid));
    for (const c of R.hands.you) {
      const el = cardEls.get(c.uid);
      if (el) el.style.opacity = legalUids.has(c.uid) ? "1" : "0.55";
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
    if (R.trick.length === 0) R.ledSuit = effectiveSuit(card, R.trump);
    R.trick.push({ player, card });
    Audio.sfx("deal");
    clearHighlight();
    moveTo(card, centerPos(player), true);
    renderHand(player);
    later(() => advanceTrickTurn(), 450);
  }

  function onCardTap(uid) {
    if (R.turnQueue[R.trick.length] !== "you") return;
    const card = R.hands.you.find((c) => c.uid === uid);
    if (!card) return;
    const legal = legalPlays(R.hands.you, R.ledSuit, R.trump);
    if (!legal.some((c) => c.uid === uid)) return;
    playCard("you", card);
  }

  function finishTrick() {
    const winner = trickWinner(R.trick, R.ledSuit, R.trump);
    R.teamTricks[TEAM_OF[winner]]++;
    for (const p of R.trick) removeCardEl(p.card);
    R.tricksPlayed++;
    R.leader = winner;
    setStatus(winner === "you" ? "You won the trick" : `${LABELS[winner]} won the trick`);
    if (R.tricksPlayed >= 5) return later(() => endHand(), 800);
    later(() => startTrick(), 800);
  }

  // ---------------- input ----------------

  container.addEventListener("click", (e) => {
    if (!R || R.over) return;
    const cardEl = e.target.closest(".card");
    if (!cardEl) return;
    const uid = Number(cardEl.dataset.uid);
    if (!R.hands.you.some((c) => c.uid === uid)) return;
    if (R.phase === "discard" && dealer === "you") {
      discardSel = discardSel === uid ? null : uid;
      renderHand("you");
      showDiscardPrompt();
      return;
    }
    if (R.phase === "play") onCardTap(uid);
  });

  // ---------------- hand / game end ----------------

  function endHand() {
    R.over = true;
    const makerTeam = TEAM_OF[R.maker];
    const result = scoreHand({ makerTeam, alone: R.alone, tricks: R.teamTricks });
    session[result.team] += result.points;
    updateScoreboard();

    const makerTricks = R.teamTricks[makerTeam];
    const plural = result.points === 1 ? "Point" : "Points";
    let headline;
    let reason;
    if (result.euchred) {
      headline = `${TEAM_LABEL[result.team]} Euchre Them \u2014 ${result.points} ${plural}`;
      reason = `${TEAM_LABEL[makerTeam]} made trump but took only ${makerTricks}.`;
    } else if (makerTricks === 5) {
      headline = `${TEAM_LABEL[result.team]} Score ${result.points} ${plural}`;
      reason = R.alone ? "Lone hand, all five tricks!" : "All five tricks!";
    } else {
      headline = `${TEAM_LABEL[result.team]} Score ${result.points} ${plural}`;
      reason = `Took ${makerTricks} tricks as the makers.`;
    }
    if (result.team === "teamA" && !result.euchred) headline = `You & Top Score ${result.points} ${plural}`;

    const rows = [
      [reason, ""],
      [`Trump:`, `${SUIT_SYMBOL[R.trump]} \u2014 called by ${LABELS[R.maker]}${R.alone ? " (alone)" : ""}`],
      [`Totals:`, `${TEAM_LABEL.teamA} ${session.teamA} \u2014 ${TEAM_LABEL.teamB} ${session.teamB}`],
    ];

    dealer = nextPlayer(dealer);

    const gameOver = session.teamA >= settings.targetScore || session.teamB >= settings.targetScore;
    if (gameOver) {
      const winner = session.teamA >= settings.targetScore ? "teamA" : "teamB";
      return showEndOverlay({
        headline: winner === "teamA" ? "You Won!" : `${TEAM_LABEL.teamB} Win`,
        rows,
        primaryLabel: "Play Again",
        primaryAction: () => {
          session = { teamA: 0, teamB: 0 };
          startHand();
        },
      });
    }
    showEndOverlay({ headline, rows, primaryLabel: "Continue", primaryAction: () => startHand() });
  }

  function showEndOverlay({ headline, rows, primaryLabel, primaryAction }) {
    Audio.sfx(headline.startsWith("You") ? "win" : "flip");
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
