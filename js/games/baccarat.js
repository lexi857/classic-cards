// Classic Cards — games/baccarat.js
// Punto Banco Baccarat. Unlike Crazy Eights, there is no opponent making
// decisions — the "Banker" hand is dealt by a fixed, official rule table
// (see bankerShouldDraw below), and the player's only decision is how to
// bet before the cards are dealt. So this module has no AI difficulty
// setting; instead it introduces the chip/bankroll system that Blackjack
// will reuse next.

import { createDeck, shuffle } from "../core/deck.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "baccarat";
export const name = "Baccarat";

export const defaultSettings = {
  numDecks: 8, // official Punto Banco uses a multi-deck shoe; 8 is standard
  bankerCommission: true, // official rule: 5% commission on Banker wins
  tiePayout: 8, // 8:1 is the standard payout; some tables use 9:1
  startingBankroll: 1000,
};

const CHIP_VALUES = [5, 25, 100, 500];

// ---------------------------------------------------------------
// Settings sheet
// ---------------------------------------------------------------

export function renderSettings(settings) {
  const s = { ...defaultSettings, ...settings };
  return `
    <div class="settings-list">
      <div class="setting-row">
        <span class="setting-row__label">Number of Decks</span>
        <select class="btn btn--small" data-game-setting="numDecks" data-game="${id}">
          ${[1, 4, 6, 8].map((n) => `<option value="${n}" ${s.numDecks === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Tie Payout</span>
        <select class="btn btn--small" data-game-setting="tiePayout" data-game="${id}">
          <option value="8" ${s.tiePayout === 8 ? "selected" : ""}>8 to 1</option>
          <option value="9" ${s.tiePayout === 9 ? "selected" : ""}>9 to 1</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Starting Bankroll</span>
        <select class="btn btn--small" data-game-setting="startingBankroll" data-game="${id}">
          ${[500, 1000, 2000, 5000].map((n) => `<option value="${n}" ${s.startingBankroll === n ? "selected" : ""}>${n} Chips</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Banker Commission (5%)</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="bankerCommission" data-game="${id}" ${s.bankerCommission ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default: 8-deck shoe, 5% Banker commission, standard third-card table. Starting Bankroll only applies the next time you go bust or press Play Again.</p>
  `;
}

// ---------------------------------------------------------------
// Baccarat point values + the official third-card ("tableau") rules
// ---------------------------------------------------------------

function pointValue(card) {
  if (card.rank === "A") return 1;
  if (["10", "J", "Q", "K"].includes(card.rank)) return 0;
  return parseInt(card.rank, 10);
}

function handTotal(cards) {
  return cards.reduce((sum, c) => sum + pointValue(c), 0) % 10;
}

// Standard Banker drawing rule, given the Banker's own two-card total and
// the point value of the Player's third card (or null if Player stood).
function bankerShouldDraw(bankerTotal, playerThirdValue) {
  if (playerThirdValue === null) return bankerTotal <= 5;
  switch (bankerTotal) {
    case 0:
    case 1:
    case 2:
      return true;
    case 3:
      return playerThirdValue !== 8;
    case 4:
      return playerThirdValue >= 2 && playerThirdValue <= 7;
    case 5:
      return playerThirdValue >= 4 && playerThirdValue <= 7;
    case 6:
      return playerThirdValue === 6 || playerThirdValue === 7;
    default:
      return false; // 7 always stands
  }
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
  let shoe = [];
  let bankroll = State.getGameData(id, "bankroll", settings.startingBankroll);
  if (bankroll > State.getHighestScore(id)) State.recordScore(id, bankroll);
  let bets = { player: 0, banker: 0, tie: 0 };
  let selectedChip = CHIP_VALUES[1];
  let phase = "betting"; // "betting" | "dealing" | "result"
  const cardEls = new Map();

  function freshShoe() {
    let cards = [];
    for (let i = 0; i < settings.numDecks; i++) cards = cards.concat(createDeck());
    return shuffle(cards);
  }

  // ---------------- layout scaffold (chrome is normal document flow;
  // only the dealt cards inside .card-zone use absolute + transform) ----

  let bankrollEl, cardZoneEl, spotEls = {}, chipTrayEl, dealBtn, clearBtn;

  function buildChrome() {
    container.innerHTML = `
      <div class="bankroll-bar">Chips: <span data-el="bankroll"></span></div>
      <div class="card-zone" data-el="card-zone"></div>
      <div class="bet-spots">
        <div class="bet-spot" data-spot="player">
          <span class="bet-spot__label">Player</span>
          <span class="bet-spot__payout">Pays 1:1</span>
          <span class="bet-spot__amount" data-el="amt-player"></span>
        </div>
        <div class="bet-spot" data-spot="banker">
          <span class="bet-spot__label">Banker</span>
          <span class="bet-spot__payout">Pays 1:1${settings.bankerCommission ? " \u2212 5%" : ""}</span>
          <span class="bet-spot__amount" data-el="amt-banker"></span>
        </div>
        <div class="bet-spot" data-spot="tie">
          <span class="bet-spot__label">Tie</span>
          <span class="bet-spot__payout">Pays ${settings.tiePayout}:1</span>
          <span class="bet-spot__amount" data-el="amt-tie"></span>
        </div>
      </div>
      <div class="chip-tray" data-el="chip-tray"></div>
      <div class="table-actions">
        <button class="btn btn--ghost" data-el="clear">Clear Bet</button>
        <button class="btn" data-el="deal">Deal</button>
      </div>
    `;
    bankrollEl = container.querySelector('[data-el="bankroll"]');
    cardZoneEl = container.querySelector('[data-el="card-zone"]');
    chipTrayEl = container.querySelector('[data-el="chip-tray"]');
    dealBtn = container.querySelector('[data-el="deal"]');
    clearBtn = container.querySelector('[data-el="clear"]');
    spotEls = {
      player: container.querySelector('[data-spot="player"]'),
      banker: container.querySelector('[data-spot="banker"]'),
      tie: container.querySelector('[data-spot="tie"]'),
    };

    chipTrayEl.innerHTML = CHIP_VALUES.map(
      (v) => `<button class="chip-btn ${v === selectedChip ? "chip-btn--selected" : ""}" data-chip="${v}">${v}</button>`
    ).join("");

    chipTrayEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-chip]");
      if (!btn) return;
      selectedChip = Number(btn.dataset.chip);
      chipTrayEl.querySelectorAll(".chip-btn").forEach((b) => b.classList.toggle("chip-btn--selected", Number(b.dataset.chip) === selectedChip));
    });

    for (const key of ["player", "banker", "tie"]) {
      spotEls[key].addEventListener("click", () => {
        if (phase !== "betting") return;
        if (bankroll < selectedChip) return;
        bankroll -= selectedChip;
        bets[key] += selectedChip;
        Audio.sfx("chip");
        renderBankrollAndBets();
      });
    }

    clearBtn.addEventListener("click", () => {
      if (phase !== "betting") return;
      bankroll += bets.player + bets.banker + bets.tie;
      bets = { player: 0, banker: 0, tie: 0 };
      renderBankrollAndBets();
    });

    dealBtn.addEventListener("click", () => {
      if (phase !== "betting") return;
      const total = bets.player + bets.banker + bets.tie;
      if (total <= 0) return;
      dealRound();
    });

    renderBankrollAndBets();
  }

  function renderBankrollAndBets() {
    bankrollEl.textContent = bankroll;
    container.querySelector('[data-el="amt-player"]').textContent = bets.player ? `${bets.player}` : "";
    container.querySelector('[data-el="amt-banker"]').textContent = bets.banker ? `${bets.banker}` : "";
    container.querySelector('[data-el="amt-tie"]').textContent = bets.tie ? `${bets.tie}` : "";
    const total = bets.player + bets.banker + bets.tie;
    dealBtn.disabled = total <= 0;
    dealBtn.style.opacity = total <= 0 ? "0.5" : "1";
    State.setGameData(id, "bankroll", bankroll);
  }

  // ---------------- cards ----------------

  function zoneRect() {
    return cardZoneEl.getBoundingClientRect();
  }

  function shoePos() {
    const { width } = zoneRect();
    return { x: width - 50, y: 6 };
  }

  function slotPositions(row, count) {
    const { width } = zoneRect();
    const spacing = 50;
    const totalW = spacing * (count - 1) + 64;
    const startX = width / 2 - totalW / 2;
    const y = row === "banker" ? 6 : 140;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y }));
  }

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
    cardZoneEl.appendChild(el);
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

  function clearCards() {
    for (const el of cardEls.values()) el.remove();
    cardEls.clear();
  }

  function ensureLabels() {
    if (cardZoneEl.querySelector(".hand-name-label")) return;
    const bankerPos = slotPositions("banker", 1)[0];
    const playerPos = slotPositions("player", 1)[0];
    cardZoneEl.insertAdjacentHTML(
      "beforeend",
      `<div class="hand-name-label" style="left:${bankerPos.x}px; top:${bankerPos.y - 16}px;">Banker</div>
       <div class="hand-total-badge" data-el="banker-total" style="left:${bankerPos.x}px; top:${bankerPos.y + 96}px;"></div>
       <div class="hand-name-label" style="left:${playerPos.x}px; top:${playerPos.y - 16}px;">Player</div>
       <div class="hand-total-badge" data-el="player-total" style="left:${playerPos.x}px; top:${playerPos.y + 96}px;"></div>`
    );
  }

  function setTotalLabel(who, cards) {
    const el = cardZoneEl.querySelector(`[data-el="${who}-total"]`);
    if (el) el.textContent = cards.length ? `Total: ${handTotal(cards)}` : "";
  }

  // ---------------- round flow ----------------

  function dealRound() {
    phase = "dealing";
    dealBtn.disabled = true;
    clearBtn.disabled = true;

    if (shoe.length < 12) shoe = freshShoe();
    clearCards();
    ensureLabels();
    setTotalLabel("banker", []);
    setTotalLabel("player", []);

    const player = [];
    const banker = [];
    const sp = shoePos();

    const drawOne = () => shoe.pop();

    let delay = 150;
    const dealStep = (hand, who, index) => {
      later(() => {
        const card = drawOne();
        hand.push(card);
        placeInstant(card, sp, false);
        void cardZoneEl.offsetWidth;
        Audio.sfx("deal");
        moveTo(card, slotPositions(who, index + 1)[index], false);
        later(() => {
          Audio.sfx("flip");
          moveTo(card, slotPositions(who, index + 1)[index], true);
          setTotalLabel(who, hand);
        }, 260);
      }, delay);
      delay += 260;
    };

    dealStep(player, "player", 0);
    dealStep(banker, "banker", 0);
    dealStep(player, "player", 1);
    dealStep(banker, "banker", 1);

    later(() => resolveThirdCards(player, banker), delay + 400);
  }

  function resolveThirdCards(player, banker) {
    const playerTotal = handTotal(player);
    const bankerTotal = handTotal(banker);
    const natural = playerTotal >= 8 || bankerTotal >= 8;

    if (natural) {
      later(() => finishRound(player, banker), 300);
      return;
    }

    const playerDraws = playerTotal <= 5;

    if (playerDraws) {
      later(() => {
        const card = shoe.pop();
        player.push(card);
        const pos = slotPositions("player", 3)[2];
        placeInstant(card, shoePos(), false);
        void cardZoneEl.offsetWidth;
        Audio.sfx("deal");
        moveTo(card, pos, false);
        later(() => {
          Audio.sfx("flip");
          moveTo(card, pos, true);
          setTotalLabel("player", player);
          proceedToBanker(player, banker, pointValue(card));
        }, 260);
      }, 300);
    } else {
      proceedToBanker(player, banker, null);
    }
  }

  function proceedToBanker(player, banker, playerThirdValue) {
    const bankerTotal = handTotal(banker);
    const draws = bankerShouldDraw(bankerTotal, playerThirdValue);

    if (!draws) {
      later(() => finishRound(player, banker), 400);
      return;
    }

    later(() => {
      const card = shoe.pop();
      banker.push(card);
      const pos = slotPositions("banker", 3)[2];
      placeInstant(card, shoePos(), false);
      void cardZoneEl.offsetWidth;
      Audio.sfx("deal");
      moveTo(card, pos, false);
      later(() => {
        Audio.sfx("flip");
        moveTo(card, pos, true);
        setTotalLabel("banker", banker);
        later(() => finishRound(player, banker), 400);
      }, 260);
    }, 300);
  }

  function finishRound(player, banker) {
    const playerTotal = handTotal(player);
    const bankerTotal = handTotal(banker);
    let winner;
    if (playerTotal > bankerTotal) winner = "player";
    else if (bankerTotal > playerTotal) winner = "banker";
    else winner = "tie";

    if (spotEls[winner]) spotEls[winner].classList.add("bet-spot--winner");

    const totalWagered = bets.player + bets.banker + bets.tie;
    let winnings = 0;
    if (winner === "tie") {
      winnings += bets.tie * (settings.tiePayout + 1);
      winnings += bets.player; // push
      winnings += bets.banker; // push
    } else if (winner === "player") {
      winnings += bets.player * 2;
    } else {
      const gross = bets.banker * 2;
      const commission = settings.bankerCommission ? bets.banker * 0.05 : 0;
      winnings += gross - commission;
    }
    winnings = Math.round(winnings);
    bankroll += winnings;
    const net = winnings - totalWagered;

    State.setGameData(id, "bankroll", bankroll);
    if (bankroll > State.getHighestScore(id)) State.recordScore(id, bankroll);

    later(() => showResult(winner, playerTotal, bankerTotal, net), 500);
  }

  function showResult(winner, playerTotal, bankerTotal, net) {
    Audio.sfx(net > 0 ? "win" : net < 0 ? "lose" : "flip");
    const headline = winner === "tie" ? "Tie!" : winner === "player" ? "Player Wins" : "Banker Wins";
    const netText = net > 0 ? `+${net} Chips` : net < 0 ? `${net} Chips` : "Push \u2014 No Change";

    const busted = bankroll <= 0;

    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">${headline}</h2>
        <div class="end-card__stats">
          <div>Player: ${playerTotal} &nbsp;\u2014&nbsp; Banker: ${bankerTotal}</div>
          <div class="divider"></div>
          <div class="${net >= 0 ? "highlight" : ""}">${netText}</div>
          <div>Chips: ${bankroll}</div>
          <div class="divider"></div>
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
        bankroll = settings.startingBankroll;
        State.setGameData(id, "bankroll", bankroll);
      }
      resetForNextRound();
    });
    container.appendChild(overlay);
  }

  function resetForNextRound() {
    bets = { player: 0, banker: 0, tie: 0 };
    phase = "betting";
    dealBtn.disabled = false;
    clearBtn.disabled = false;
    for (const el of Object.values(spotEls)) el.classList.remove("bet-spot--winner");
    renderBankrollAndBets();
  }

  // ---------------- boot ----------------

  shoe = freshShoe();
  buildChrome();

  return {
    unmount() {
      destroyed = true;
      for (const t of timers) clearTimeout(t);
    },
  };
}
