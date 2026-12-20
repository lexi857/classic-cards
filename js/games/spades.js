// Classic Cards — games/spades.js
// Spades builds on Hearts' 4-player seating/turn-order foundation but
// adds two new dimensions: bidding (each player commits to a trick
// count before play starts) and fixed partnerships — You+Top vs.
// Left+Right, since partners sit across from each other in this
// seating. Spades are always trump; there's no forced opening lead
// like Hearts' 2 of clubs, so a dealer position rotates each hand
// instead, and the player left of the dealer bids and leads first.

import { createDeck, shuffle, SUIT_SYMBOL } from "../core/deck.js";
import { POKER_RANK_VALUE as RANK_VALUE } from "../core/poker-hand.js";
import { chance } from "../core/ai-core.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "spades";
export const name = "Spades";

const ORDER = ["you", "left", "top", "right"];
const LABELS = { you: "You", left: "Left", top: "Top", right: "Right" };
const TEAMS = { teamA: ["you", "top"], teamB: ["left", "right"] };
const TEAM_OF = { you: "teamA", top: "teamA", left: "teamB", right: "teamB" };
const TEAM_LABEL = { teamA: "You & Top", teamB: "Left & Right" };

export const defaultSettings = {
  aiDifficulty: "medium",
  targetScore: 500,
  nilEnabled: true,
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
          ${[200, 300, 500].map((n) => `<option value="${n}" ${s.targetScore === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: Nil Bidding</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="nilEnabled" data-game="${id}" ${s.nilEnabled ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default. You and Top are partners against Left and Right. Spades are always trump and can't be led until broken. Each player bids a trick count (or Nil, betting on zero tricks) before play; your team scores 10 per trick bid if you make it, loses 10 per trick bid if you don't, plus 1 point per overtrick ("bag") — every 10 bags costs 100 points. A successful Nil is worth 100; a failed one costs 100.</p>
  `;
}

// ---------------------------------------------------------------
// Pure rules logic (unit-tested independently of the DOM)
// ---------------------------------------------------------------

function legalPlays(hand, { ledSuit, spadesBroken, isLeading }) {
  if (isLeading) {
    const nonSpades = hand.filter((c) => c.suit !== "spades");
    if (!spadesBroken && nonSpades.length > 0) return nonSpades;
    return hand;
  }
  const followSuit = hand.filter((c) => c.suit === ledSuit);
  if (followSuit.length > 0) return followSuit;
  return hand;
}

function trickWinner(plays, ledSuit) {
  const spadesPlayed = plays.filter((p) => p.card.suit === "spades");
  const contest = spadesPlayed.length > 0 ? spadesPlayed : plays.filter((p) => p.card.suit === ledSuit);
  let best = contest[0];
  for (const p of contest) {
    if (RANK_VALUE[p.card.rank] > RANK_VALUE[best.card.rank]) best = p;
  }
  return best.player;
}

function scoreHand(bids, tricksWonBy, priorBags) {
  const result = {};
  for (const [teamName, members] of Object.entries(TEAMS)) {
    const [p1, p2] = members;
    const numericBid = (bids[p1] === "nil" ? 0 : bids[p1]) + (bids[p2] === "nil" ? 0 : bids[p2]);
    const tricks = tricksWonBy[p1] + tricksWonBy[p2];
    let score = 0;
    let bags = priorBags[teamName] || 0;

    if (tricks >= numericBid) {
      score += numericBid * 10;
      const over = tricks - numericBid;
      score += over;
      bags += over;
    } else {
      score -= numericBid * 10;
    }

    for (const p of [p1, p2]) {
      if (bids[p] === "nil") score += tricksWonBy[p] === 0 ? 100 : -100;
    }

    const bagPenalties = Math.floor(bags / 10);
    score -= bagPenalties * 100;
    bags = bags % 10;
    result[teamName] = { score, bags, tricks, numericBid };
  }
  return result;
}

// ---------------------------------------------------------------
// AI heuristics
// ---------------------------------------------------------------

function estimateBid(hand) {
  const bySuit = { spades: [], hearts: [], diamonds: [], clubs: [] };
  for (const c of hand) bySuit[c.suit].push(c);
  let est = 0;
  for (const suit in bySuit) {
    const cards = [...bySuit[suit]].sort((a, b) => RANK_VALUE[b.rank] - RANK_VALUE[a.rank]);
    if (suit === "spades") {
      cards.forEach((c, i) => {
        if (RANK_VALUE[c.rank] >= 13 - i) est += 1;
      });
      if (cards.length > 3) est += (cards.length - 3) * 0.5;
    } else {
      if (cards[0]?.rank === "A") est += 1;
      if (cards[0]?.rank === "K" && cards.length <= 4) est += 0.6;
      if (cards.length === 0) est += 0.3;
    }
  }
  return Math.max(0, Math.min(13, Math.round(est)));
}

function aiChooseBid(hand, nilEnabled, difficulty) {
  const est = estimateBid(hand);
  const hasHighCards = hand.some((c) => ["A", "K"].includes(c.rank) || (c.suit === "spades" && RANK_VALUE[c.rank] >= 11));
  if (nilEnabled && est === 0 && !hasHighCards && chance({ easy: 0.2, medium: 0.4, hard: 0.5 }[difficulty] ?? 0.4)) {
    return "nil";
  }
  return est;
}

function aiChoosePlay(legal, { trick, ledSuit, isLeading, teamNeedsTricks }, difficulty, isNilBidder) {
  if (legal.length === 1) return legal[0];

  if (isNilBidder) {
    return [...legal].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
  }

  const randomness = { easy: 0.3, medium: 0.12, hard: 0.03 }[difficulty] ?? 0.12;
  if (chance(randomness)) return legal[Math.floor(Math.random() * legal.length)];

  if (isLeading) {
    const nonSpades = legal.filter((c) => c.suit !== "spades");
    const pool = nonSpades.length > 0 ? nonSpades : legal;
    return [...pool].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
  }

  const canFollowSuit = legal[0].suit === ledSuit;
  const spadesInTrick = trick.filter((p) => p.card.suit === "spades");
  const currentlyWinningIsSpade = spadesInTrick.length > 0;
  const currentBestValue = currentlyWinningIsSpade
    ? Math.max(...spadesInTrick.map((p) => RANK_VALUE[p.card.rank]))
    : Math.max(...trick.filter((p) => p.card.suit === ledSuit).map((p) => RANK_VALUE[p.card.rank]));

  if (canFollowSuit) {
    if (currentlyWinningIsSpade) {
      return [...legal].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
    }
    const winners = legal.filter((c) => RANK_VALUE[c.rank] > currentBestValue);
    const losers = legal.filter((c) => RANK_VALUE[c.rank] <= currentBestValue);
    if (teamNeedsTricks && winners.length > 0) {
      return [...winners].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
    }
    if (losers.length > 0) return [...losers].sort((a, b) => RANK_VALUE[b.rank] - RANK_VALUE[a.rank])[0];
    return [...legal].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
  }

  const spadesHeld = legal.filter((c) => c.suit === "spades");
  if (spadesHeld.length > 0 && (teamNeedsTricks || !currentlyWinningIsSpade)) {
    if (currentlyWinningIsSpade) {
      const winningSpades = spadesHeld.filter((c) => RANK_VALUE[c.rank] > currentBestValue);
      if (winningSpades.length > 0) return [...winningSpades].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
    } else {
      return [...spadesHeld].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
    }
  }
  const nonSpades = legal.filter((c) => c.suit !== "spades");
  const pool = nonSpades.length > 0 ? nonSpades : legal;
  return [...pool].sort((a, b) => RANK_VALUE[a.rank] - RANK_VALUE[b.rank])[0];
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
  let session = { teamA: 0, teamB: 0 };
  let bags = { teamA: 0, teamB: 0 };
  let dealer = "you";
  let R = null;
  const cardEls = new Map();

  // ---------------- chrome ----------------

  let statusEl, scoreEl, actionsEl, tableZoneEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="table-status" data-el="status"></div>
      <div class="hand-rank-badge" data-el="score" style="position:absolute; left:0; width:100%; top:30px;"></div>
      <div class="card-zone" data-el="table-zone" style="height:420px; position:absolute; left:0; top:56px; width:100%;"></div>
      <div class="table-actions table-actions--compact" data-el="actions" style="position:absolute; left:0; width:100%; bottom:130px; padding:0 12px; box-sizing:border-box; flex-wrap:wrap;" hidden></div>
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
    scoreEl.textContent = `${TEAM_LABEL.teamA}: ${session.teamA} (${bags.teamA} bags)   ${TEAM_LABEL.teamB}: ${session.teamB} (${bags.teamB} bags)`;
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
      hand.forEach((card, i) => moveTo(card, positions[i], true));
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

  // ---------------- deal & bidding ----------------

  function clockwiseFrom(player) {
    const idx = ORDER.indexOf(player);
    return [0, 1, 2, 3].map((i) => ORDER[(idx + i) % 4]);
  }

  function startHand() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();

    const deck = shuffle(createDeck());
    R = {
      hands: {
        you: deck.splice(0, 13),
        left: deck.splice(0, 13),
        top: deck.splice(0, 13),
        right: deck.splice(0, 13),
      },
      bids: { you: null, left: null, top: null, right: null },
      collected: { you: [], left: [], top: [], right: [] },
      tricksWonBy: { you: 0, left: 0, top: 0, right: 0 },
      spadesBroken: false,
      tricksPlayed: 0,
      trick: [],
      trickLedSuit: null,
      leader: null,
      turnQueue: [],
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

    later(() => startBidding(), delay + 300);
  }

  function startBidding() {
    R.biddingOrder = clockwiseFrom(ORDER[(ORDER.indexOf(dealer) + 1) % 4]);
    R.biddingIndex = 0;
    advanceBidding();
  }

  function advanceBidding() {
    if (R.biddingIndex >= 4) return beginPlay();
    const player = R.biddingOrder[R.biddingIndex];
    if (player === "you") {
      setStatus("Your Bid \u2014 choose a trick count");
      showBidPrompt();
    } else {
      setStatus(`${LABELS[player]} is bidding\u2026`);
      later(() => {
        R.bids[player] = aiChooseBid(R.hands[player], settings.nilEnabled, settings.aiDifficulty);
        announceBid(player);
        R.biddingIndex++;
        later(() => advanceBidding(), 500);
      }, 600 + Math.random() * 400);
    }
  }

  function announceBid(player) {
    const label = R.bids[player] === "nil" ? "Nil" : R.bids[player];
    setStatus(`${player === "you" ? "You" : LABELS[player]} bid ${label}.`);
  }

  function showBidPrompt() {
    actionsEl.hidden = false;
    const numberButtons = Array.from({ length: 8 }, (_, i) => i).map((n) => `<button class="btn btn--small" data-bid="${n}">${n}</button>`).join("");
    actionsEl.innerHTML = `
      <div style="display:flex; flex-wrap:wrap; gap:6px; justify-content:center; width:100%;">
        ${numberButtons}
        ${settings.nilEnabled ? '<button class="btn btn--ghost btn--small" data-bid="nil">Nil</button>' : ""}
      </div>
    `;
    actionsEl.querySelectorAll("[data-bid]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const val = btn.dataset.bid === "nil" ? "nil" : Number(btn.dataset.bid);
        R.bids.you = val;
        actionsEl.hidden = true;
        announceBid("you");
        R.biddingIndex++;
        later(() => advanceBidding(), 500);
      });
    });
  }

  // ---------------- trick play ----------------

  function beginPlay() {
    R.leader = R.biddingOrder[0];
    startTrick();
  }

  function startTrick() {
    R.trick = [];
    R.trickLedSuit = null;
    R.turnQueue = clockwiseFrom(R.leader);
    setStatus(R.leader === "you" ? "Your Lead" : `${LABELS[R.leader]} Leads`);
    advanceTrickTurn();
  }

  function teamNeedsTricksFor(player) {
    const team = TEAM_OF[player];
    const [p1, p2] = TEAMS[team];
    const bidTotal = (R.bids[p1] === "nil" ? 0 : R.bids[p1]) + (R.bids[p2] === "nil" ? 0 : R.bids[p2]);
    const wonSoFar = R.tricksWonBy[p1] + R.tricksWonBy[p2];
    return wonSoFar < bidTotal;
  }

  function advanceTrickTurn() {
    if (destroyed || R.over) return;
    if (R.trick.length === 4) return later(() => finishTrick(), 700);

    const player = R.turnQueue[R.trick.length];
    const isLeading = R.trick.length === 0;
    const legal = legalPlays(R.hands[player], { ledSuit: R.trickLedSuit, spadesBroken: R.spadesBroken, isLeading });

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
          { trick: R.trick, ledSuit: R.trickLedSuit, isLeading, teamNeedsTricks: teamNeedsTricksFor(player) },
          settings.aiDifficulty,
          R.bids[player] === "nil"
        );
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
    if (card.suit === "spades") R.spadesBroken = true;
    R.trick.push({ player, card });

    Audio.sfx("deal");
    clearHighlight();
    moveTo(card, centerPos(player), true);
    renderHand(player);

    later(() => advanceTrickTurn(), 400);
  }

  function onCardTap(uid) {
    if (R.turnQueue[R.trick.length] !== "you") return;
    const card = R.hands.you.find((c) => c.uid === uid);
    if (!card) return;
    const isLeading = R.trick.length === 0;
    const legal = legalPlays(R.hands.you, { ledSuit: R.trickLedSuit, spadesBroken: R.spadesBroken, isLeading });
    if (!legal.some((c) => c.uid === uid)) return;
    playCard("you", card);
  }

  function finishTrick() {
    const winner = trickWinner(R.trick, R.trickLedSuit);
    R.collected[winner].push(...R.trick.map((p) => p.card));
    R.tricksWonBy[winner]++;
    for (const p of R.trick) removeCardEl(p.card);

    R.tricksPlayed++;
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
    onCardTap(uid);
  });

  // ---------------- hand / game end ----------------

  function endHand() {
    R.over = true;
    const results = scoreHand(R.bids, R.tricksWonBy, bags);
    session.teamA += results.teamA.score;
    session.teamB += results.teamB.score;
    bags.teamA = results.teamA.bags;
    bags.teamB = results.teamB.bags;
    updateScoreboard();

    const gameOver = session.teamA >= settings.targetScore || session.teamB >= settings.targetScore;
    const tied = session.teamA === session.teamB;

    const rows = [
      [`${TEAM_LABEL.teamA} bid ${R.bids.you === "nil" ? "Nil" : R.bids.you} + ${R.bids.top === "nil" ? "Nil" : R.bids.top}, took ${results.teamA.tricks}:`, `${results.teamA.score >= 0 ? "+" : ""}${results.teamA.score}`],
      [`${TEAM_LABEL.teamB} bid ${R.bids.left === "nil" ? "Nil" : R.bids.left} + ${R.bids.right === "nil" ? "Nil" : R.bids.right}, took ${results.teamB.tricks}:`, `${results.teamB.score >= 0 ? "+" : ""}${results.teamB.score}`],
    ];

    dealer = ORDER[(ORDER.indexOf(dealer) + 1) % 4];

    if (gameOver && !tied) {
      const winner = session.teamA > session.teamB ? "teamA" : "teamB";
      showEndOverlay({
        headline: winner === "teamA" ? "You Won!" : `${TEAM_LABEL.teamB} Wins`,
        rows: [...rows, [`Final:`, `${TEAM_LABEL.teamA} ${session.teamA} \u2014 ${TEAM_LABEL.teamB} ${session.teamB}`]],
        primaryLabel: "Play Again",
        primaryAction: () => {
          session = { teamA: 0, teamB: 0 };
          bags = { teamA: 0, teamB: 0 };
          startHand();
        },
      });
      return;
    }

    showEndOverlay({
      headline: "Hand Complete",
      rows: [...rows, [`Totals:`, `${TEAM_LABEL.teamA} ${session.teamA} \u2014 ${TEAM_LABEL.teamB} ${session.teamB}`]],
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
