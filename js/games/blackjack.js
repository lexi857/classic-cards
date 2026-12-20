// Classic Cards — games/blackjack.js
// Like Baccarat, the "dealer" isn't a decision-making opponent — it plays
// a fixed official rule (hit until 17, stand after, with an optional
// "hits soft 17" house rule). The player's decisions are Hit / Stand /
// Double Down / Split / Insurance. Reuses the chip-bankroll pattern
// introduced in games/baccarat.js.

import { createDeck, shuffle } from "../core/deck.js";
import { State } from "../core/state.js";
import { Audio } from "../core/audio.js";

export const id = "blackjack";
export const name = "Blackjack";

export const defaultSettings = {
  numDecks: 6,
  dealerHitsSoft17: false, // official/common rule: dealer stands on all 17s
  blackjackPayout: 1.5, // 3:2 is official; 6:5 is a worse house variant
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
          ${[1, 2, 4, 6, 8].map((n) => `<option value="${n}" ${s.numDecks === n ? "selected" : ""}>${n}</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Blackjack Payout</span>
        <select class="btn btn--small" data-game-setting="blackjackPayout" data-game="${id}">
          <option value="1.5" ${s.blackjackPayout === 1.5 ? "selected" : ""}>3 to 2 (Official)</option>
          <option value="1.2" ${s.blackjackPayout === 1.2 ? "selected" : ""}>6 to 5</option>
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">Starting Bankroll</span>
        <select class="btn btn--small" data-game-setting="startingBankroll" data-game="${id}">
          ${[500, 1000, 2000, 5000].map((n) => `<option value="${n}" ${s.startingBankroll === n ? "selected" : ""}>${n} Chips</option>`).join("")}
        </select>
      </div>
      <div class="setting-row">
        <span class="setting-row__label">House Rule: Dealer Hits Soft 17</span>
        <label class="toggle">
          <input type="checkbox" data-game-setting="dealerHitsSoft17" data-game="${id}" ${s.dealerHitsSoft17 ? "checked" : ""}>
          <span class="toggle__track"></span><span class="toggle__thumb"></span>
        </label>
      </div>
    </div>
    <p class="settings-empty-note">Official rules apply by default: dealer stands on all 17s, blackjack pays 3:2. Split allows one split per hand (no resplitting), double down after split, and split Aces receive exactly one card each.</p>
  `;
}

// ---------------------------------------------------------------
// Blackjack hand values
// ---------------------------------------------------------------

function bjCardValue(card) {
  if (card.rank === "A") return 11;
  if (["10", "J", "Q", "K"].includes(card.rank)) return 10;
  return parseInt(card.rank, 10);
}

// Returns { total, soft } — soft = true if an Ace is still being counted
// as 11 in the returned total (needed for the dealer's soft-17 rule).
function handValue(cards) {
  let total = cards.reduce((sum, c) => sum + bjCardValue(c), 0);
  let aces = cards.filter((c) => c.rank === "A").length;
  while (total > 21 && aces > 0) {
    total -= 10;
    aces--;
  }
  // If any Ace is still being counted as 11 (i.e. wasn't downgraded to
  // 1 above), the hand is "soft" — relevant for the dealer's soft-17 rule.
  return { total, soft: aces > 0 };
}

function isBlackjack(cards) {
  return cards.length === 2 && handValue(cards).total === 21;
}

function dealerShouldHit(dealerCards, hitsSoft17) {
  const v = handValue(dealerCards);
  if (v.total < 17) return true;
  if (v.total === 17 && v.soft && hitsSoft17) return true;
  return false;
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

  let mainBet = 0;
  let selectedChip = CHIP_VALUES[1];
  let phase = "betting"; // betting | insurance | player | dealer | result
  let dealer = [];
  let hands = []; // [{ cards, bet, doubled, busted, stood, isSplitAces }]
  let activeHandIndex = 0;
  let insuranceBet = 0;
  const cardEls = new Map();

  function freshShoe() {
    let cards = [];
    for (let i = 0; i < settings.numDecks; i++) cards = cards.concat(createDeck());
    return shuffle(cards);
  }

  // ---------------- chrome ----------------

  let bankrollEl, cardZoneEl, betSpotEl, chipTrayEl, dealBtn, clearBtn, actionsEl, highlightEl;

  function buildChrome() {
    container.innerHTML = `
      <div class="bankroll-bar">Chips: <span data-el="bankroll"></span></div>
      <div class="card-zone" data-el="card-zone" style="height:300px;"></div>
      <div class="bet-spots bet-spots--single">
        <div class="bet-spot" data-spot="main">
          <span class="bet-spot__label">Your Bet</span>
          <span class="bet-spot__payout">Blackjack pays ${settings.blackjackPayout === 1.5 ? "3:2" : "6:5"}</span>
          <span class="bet-spot__amount" data-el="amt-main"></span>
        </div>
      </div>
      <div class="chip-tray" data-el="chip-tray"></div>
      <div class="table-actions" data-el="pre-deal-actions">
        <button class="btn btn--ghost" data-el="clear">Clear Bet</button>
        <button class="btn" data-el="deal">Deal</button>
      </div>
      <div class="table-actions table-actions--compact" data-el="in-hand-actions" hidden>
        <button class="btn" data-el="hit">Hit</button>
        <button class="btn" data-el="stand">Stand</button>
        <button class="btn" data-el="double">Double</button>
        <button class="btn" data-el="split">Split</button>
      </div>
    `;
    bankrollEl = container.querySelector('[data-el="bankroll"]');
    cardZoneEl = container.querySelector('[data-el="card-zone"]');
    chipTrayEl = container.querySelector('[data-el="chip-tray"]');
    dealBtn = container.querySelector('[data-el="deal"]');
    clearBtn = container.querySelector('[data-el="clear"]');
    betSpotEl = container.querySelector('[data-spot="main"]');
    actionsEl = {
      preDeal: container.querySelector('[data-el="pre-deal-actions"]'),
      inHand: container.querySelector('[data-el="in-hand-actions"]'),
      hit: container.querySelector('[data-el="hit"]'),
      stand: container.querySelector('[data-el="stand"]'),
      double: container.querySelector('[data-el="double"]'),
      split: container.querySelector('[data-el="split"]'),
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

    betSpotEl.addEventListener("click", () => {
      if (phase !== "betting") return;
      if (bankroll < selectedChip) return;
      bankroll -= selectedChip;
      mainBet += selectedChip;
      Audio.sfx("chip");
      renderBankrollAndBet();
    });

    clearBtn.addEventListener("click", () => {
      if (phase !== "betting") return;
      bankroll += mainBet;
      mainBet = 0;
      renderBankrollAndBet();
    });

    dealBtn.addEventListener("click", () => {
      if (phase !== "betting" || mainBet <= 0) return;
      dealRound();
    });

    actionsEl.hit.addEventListener("click", () => playerHit());
    actionsEl.stand.addEventListener("click", () => playerStand());
    actionsEl.double.addEventListener("click", () => playerDouble());
    actionsEl.split.addEventListener("click", () => playerSplit());

    renderBankrollAndBet();
  }

  function renderBankrollAndBet() {
    bankrollEl.textContent = bankroll;
    container.querySelector('[data-el="amt-main"]').textContent = mainBet ? `${mainBet}` : "";
    dealBtn.disabled = mainBet <= 0;
    dealBtn.style.opacity = mainBet <= 0 ? "0.5" : "1";
    State.setGameData(id, "bankroll", bankroll);
  }

  // ---------------- card rendering ----------------

  function zoneRect() {
    return cardZoneEl.getBoundingClientRect();
  }

  function shoePos() {
    const { width } = zoneRect();
    return { x: width - 50, y: 6 };
  }

  function dealerSlotPositions(count) {
    const { width } = zoneRect();
    const spacing = Math.min(50, Math.max(28, (width * 0.7) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + 64;
    const startX = width / 2 - totalW / 2;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y: 6 }));
  }

  function playerSlotPositions(handIndex, count, totalHands) {
    const { width } = zoneRect();
    const laneWidth = width / totalHands;
    const spacing = Math.min(34, Math.max(20, (laneWidth * 0.82) / Math.max(count - 1, 1)));
    const totalW = spacing * Math.max(count - 1, 0) + 64;
    const startX = laneWidth * handIndex + laneWidth / 2 - totalW / 2;
    return Array.from({ length: count }, (_, i) => ({ x: startX + spacing * i, y: 160 }));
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
    cardZoneEl.querySelectorAll(".hand-total-badge, .hand-name-label, .hand-highlight").forEach((el) => el.remove());
  }

  function labelFor(key) {
    let el = cardZoneEl.querySelector(`[data-el="${key}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "hand-total-badge";
      el.dataset.el = key;
      cardZoneEl.appendChild(el);
    }
    return el;
  }

  function updateDealerLabel(cards, revealed) {
    const el = labelFor("dealer-total");
    const pos = dealerSlotPositions(Math.max(cards.length, 1))[0];
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y + 96}px`;
    if (!revealed) {
      el.textContent = cards.length ? `Showing: ${cards[0].rank}` : "";
    } else {
      const v = handValue(cards);
      el.textContent = `Total: ${v.total}${v.soft ? " (soft)" : ""}`;
    }
  }

  function updateHandLabel(handIndex, hand, totalHands) {
    const el = labelFor(`hand-${handIndex}-total`);
    const pos = playerSlotPositions(handIndex, Math.max(hand.cards.length, 1), totalHands)[0];
    el.style.left = `${pos.x}px`;
    el.style.top = `${pos.y + 96}px`;
    const v = handValue(hand.cards);
    let text = `Total: ${v.total}${v.soft ? " (soft)" : ""}`;
    if (hand.busted) text += " \u2014 Bust";
    else if (isBlackjack(hand.cards)) text = "Blackjack!";
    el.textContent = text;
  }

  function updateActiveHighlight() {
    if (!highlightEl) {
      highlightEl = document.createElement("div");
      highlightEl.className = "hand-highlight";
      cardZoneEl.appendChild(highlightEl);
    }
    if (phase !== "player" || !hands[activeHandIndex]) {
      highlightEl.style.opacity = "0";
      return;
    }
    const hand = hands[activeHandIndex];
    const positions = playerSlotPositions(activeHandIndex, Math.max(hand.cards.length, 1), hands.length);
    const first = positions[0];
    const last = positions[positions.length - 1];
    highlightEl.style.opacity = "1";
    highlightEl.style.left = `${first.x - 8}px`;
    highlightEl.style.top = `${first.y - 8}px`;
    highlightEl.style.width = `${last.x - first.x + 64 + 16}px`;
    highlightEl.style.height = `106px`;
  }

  // ---------------- round flow ----------------

  function dealRound() {
    phase = "dealing";
    dealBtn.disabled = true;
    clearBtn.disabled = true;

    if (shoe.length < 15) shoe = freshShoe();
    clearCards();

    dealer = [];
    hands = [{ cards: [], bet: mainBet, doubled: false, busted: false, stood: false, isSplitAces: false }];
    activeHandIndex = 0;
    insuranceBet = 0;

    const sp = shoePos();
    let delay = 150;

    const dealCard = (target, isPlayer, faceUp, onDone) => {
      later(() => {
        const card = shoe.pop();
        target.push(card);
        placeInstant(card, sp, false);
        void cardZoneEl.offsetWidth;
        Audio.sfx("deal");
        const pos = isPlayer
          ? playerSlotPositions(0, target.length, 1)[target.length - 1]
          : dealerSlotPositions(target.length)[target.length - 1];
        moveTo(card, pos, false);
        later(() => {
          if (faceUp) {
            Audio.sfx("flip");
            moveTo(card, pos, true);
          }
          if (isPlayer) updateHandLabel(0, hands[0], 1);
          else updateDealerLabel(dealer, false);
          if (onDone) onDone();
        }, 260);
      }, delay);
      delay += 260;
    };

    dealCard(hands[0].cards, true, true);
    dealCard(dealer, false, true);
    dealCard(hands[0].cards, true, true);
    dealCard(dealer, false, false); // hole card stays face down

    later(() => afterInitialDeal(), delay + 300);
  }

  function afterInitialDeal() {
    const dealerUp = dealer[0];
    if (dealerUp.rank === "A") {
      offerInsurance();
    } else {
      checkNaturals();
    }
  }

  function offerInsurance() {
    phase = "insurance";
    const panel = document.createElement("div");
    panel.className = "suit-picker";
    panel.innerHTML = `
      <div class="suit-picker__panel">
        <p class="suit-picker__title">Dealer shows an Ace \u2014 Insurance?</p>
        <p class="settings-empty-note" style="margin-top:-6px;">Costs ${Math.floor(mainBet / 2)} chips. Pays 2:1 if the dealer has Blackjack.</p>
        <div class="end-card__actions" style="margin-top:10px;">
          <button class="btn" data-insure="yes">Take Insurance</button>
          <button class="btn btn--ghost" data-insure="no">No Insurance</button>
        </div>
      </div>
    `;
    panel.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-insure]");
      if (!btn) return;
      if (btn.dataset.insure === "yes") {
        insuranceBet = Math.floor(mainBet / 2);
        bankroll -= insuranceBet;
        renderBankrollAndBet();
      }
      panel.remove();
      checkNaturals();
    });
    container.appendChild(panel);
  }

  function checkNaturals() {
    const dealerBJ = isBlackjack(dealer);
    const playerBJ = isBlackjack(hands[0].cards);

    if (dealerBJ || playerBJ) {
      later(() => {
        Audio.sfx("flip");
        moveTo(dealer[1], dealerSlotPositions(2)[1], true);
        updateDealerLabel(dealer, true);
        later(() => finishRound(), 500);
      }, 200);
      return;
    }

    beginPlayerTurn();
  }

  function beginPlayerTurn() {
    phase = "player";
    actionsEl.preDeal.hidden = true;
    actionsEl.inHand.hidden = false;
    refreshActionAvailability();
    updateActiveHighlight();
  }

  function currentHand() {
    return hands[activeHandIndex];
  }

  function refreshActionAvailability() {
    const hand = currentHand();
    if (!hand) return;
    const canDouble = hand.cards.length === 2 && !hand.isSplitAces && bankroll >= hand.bet;
    const canSplit =
      hands.length === 1 &&
      hand.cards.length === 2 &&
      hand.cards[0].rank === hand.cards[1].rank &&
      bankroll >= hand.bet;
    const canHit = !hand.isSplitAces;
    actionsEl.double.disabled = !canDouble;
    actionsEl.split.disabled = !canSplit;
    actionsEl.hit.disabled = !canHit;
  }

  function playerHit() {
    if (phase !== "player") return;
    const hand = currentHand();
    later(() => {
      const card = shoe.pop();
      hand.cards.push(card);
      placeInstant(card, shoePos(), false);
      void cardZoneEl.offsetWidth;
      Audio.sfx("deal");
      const pos = playerSlotPositions(activeHandIndex, hand.cards.length, hands.length)[hand.cards.length - 1];
      moveTo(card, pos, false);
      later(() => {
        Audio.sfx("flip");
        moveTo(card, pos, true);
        updateHandLabel(activeHandIndex, hand, hands.length);
        updateActiveHighlight();
        const v = handValue(hand.cards);
        if (v.total > 21) {
          hand.busted = true;
          advanceHand();
        } else {
          refreshActionAvailability();
        }
      }, 260);
    }, 150);
  }

  function playerStand() {
    if (phase !== "player") return;
    hands[activeHandIndex].stood = true;
    advanceHand();
  }

  function playerDouble() {
    if (phase !== "player") return;
    const hand = currentHand();
    if (bankroll < hand.bet) return;
    bankroll -= hand.bet;
    hand.bet *= 2;
    hand.doubled = true;
    renderBankrollAndBet();

    later(() => {
      const card = shoe.pop();
      hand.cards.push(card);
      placeInstant(card, shoePos(), false);
      void cardZoneEl.offsetWidth;
      Audio.sfx("deal");
      const pos = playerSlotPositions(activeHandIndex, hand.cards.length, hands.length)[hand.cards.length - 1];
      moveTo(card, pos, false);
      later(() => {
        Audio.sfx("flip");
        moveTo(card, pos, true);
        updateHandLabel(activeHandIndex, hand, hands.length);
        const v = handValue(hand.cards);
        if (v.total > 21) hand.busted = true;
        hand.stood = true;
        advanceHand();
      }, 260);
    }, 150);
  }

  function playerSplit() {
    if (phase !== "player") return;
    const hand = currentHand();
    if (hands.length !== 1 || hand.cards.length !== 2 || hand.cards[0].rank !== hand.cards[1].rank) return;
    if (bankroll < hand.bet) return;

    const isAces = hand.cards[0].rank === "A";
    bankroll -= hand.bet;
    const secondCard = hand.cards.pop();
    const newHand = { cards: [secondCard], bet: hand.bet, doubled: false, busted: false, stood: false, isSplitAces: isAces };
    hands.push(newHand);
    renderBankrollAndBet();

    // Deal one fresh card to each split hand.
    let delay = 150;
    [hands[0], hands[1]].forEach((h, idx) => {
      later(() => {
        const card = shoe.pop();
        h.cards.push(card);
        placeInstant(card, shoePos(), false);
        void cardZoneEl.offsetWidth;
        Audio.sfx("deal");
        const pos = playerSlotPositions(idx, h.cards.length, 2)[h.cards.length - 1];
        moveTo(card, pos, false);
        later(() => {
          Audio.sfx("flip");
          moveTo(card, pos, true);
          updateHandLabel(idx, h, 2);
          updateHandLabel(1 - idx, hands[1 - idx], 2);
          if (idx === 1) {
            if (isAces) {
              // Split Aces: exactly one card each, then forced stand.
              hands[0].stood = true;
              hands[1].stood = true;
              activeHandIndex = 0;
              advanceHand();
            } else {
              refreshActionAvailability();
              updateActiveHighlight();
            }
          }
        }, 260);
      }, delay);
      delay += 260;
    });
  }

  function advanceHand() {
    updateActiveHighlight();
    if (activeHandIndex < hands.length - 1) {
      activeHandIndex++;
      refreshActionAvailability();
      updateActiveHighlight();
      return;
    }
    // All hands done — dealer's turn (unless every hand busted, in which
    // case the dealer's play can't change the outcome, but we still
    // reveal the hole card for transparency).
    actionsEl.inHand.hidden = true;
    actionsEl.preDeal.hidden = false;
    dealBtn.disabled = true;
    clearBtn.disabled = true;
    phase = "dealer";
    later(() => dealerTurn(), 400);
  }

  function dealerTurn() {
    Audio.sfx("flip");
    moveTo(dealer[1], dealerSlotPositions(2)[1], true);
    updateDealerLabel(dealer, true);

    const allBusted = hands.every((h) => h.busted);
    if (allBusted) {
      later(() => finishRound(), 500);
      return;
    }

    const step = () => {
      if (dealerShouldHit(dealer, settings.dealerHitsSoft17)) {
        later(() => {
          const card = shoe.pop();
          dealer.push(card);
          placeInstant(card, shoePos(), false);
          void cardZoneEl.offsetWidth;
          Audio.sfx("deal");
          const pos = dealerSlotPositions(dealer.length)[dealer.length - 1];
          moveTo(card, pos, false);
          later(() => {
            Audio.sfx("flip");
            moveTo(card, pos, true);
            updateDealerLabel(dealer, true);
            step();
          }, 260);
        }, 500);
      } else {
        later(() => finishRound(), 500);
      }
    };
    later(step, 400);
  }

  // ---------------- resolution ----------------

  function finishRound() {
    phase = "result";
    const dealerBJ = isBlackjack(dealer);
    const dealerVal = handValue(dealer);
    const dealerBusted = dealerVal.total > 21;

    let netTotal = 0;
    const handResults = [];

    // NOTE: every hand's stake (initial bet, doubles, split bets) was
    // already deducted from bankroll at the time it was placed. So here
    // we only ever ADD what the hand is owed back — never re-subtract
    // a loss, or the loss would be counted twice.
    for (const hand of hands) {
      const playerBJ = isBlackjack(hand.cards) && hands.length === 1; // BJ only counts on an unsplit natural
      const playerVal = handValue(hand.cards);
      let outcome; // win | lose | push | blackjack

      if (hand.busted) {
        outcome = "lose";
      } else if (playerBJ && dealerBJ) {
        outcome = "push";
      } else if (playerBJ) {
        outcome = "blackjack";
      } else if (dealerBJ) {
        outcome = "lose";
      } else if (dealerBusted) {
        outcome = "win";
      } else if (playerVal.total > dealerVal.total) {
        outcome = "win";
      } else if (playerVal.total < dealerVal.total) {
        outcome = "lose";
      } else {
        outcome = "push";
      }

      let credit; // total chips returned to bankroll for this hand
      if (outcome === "lose") credit = 0;
      else if (outcome === "win") credit = hand.bet * 2;
      else if (outcome === "blackjack") credit = Math.round(hand.bet * (1 + settings.blackjackPayout));
      else credit = hand.bet; // push — stake returned, no profit

      bankroll += credit;
      netTotal += credit - hand.bet;
      handResults.push({ outcome, total: playerVal.total });
    }

    // Insurance settles independently of the main hand(s). The insurance
    // stake was already deducted when taken, same logic applies.
    let insuranceNet = 0;
    if (insuranceBet > 0) {
      if (dealerBJ) {
        const insuranceCredit = insuranceBet * 3; // stake back + 2:1 payout
        bankroll += insuranceCredit;
        insuranceNet = insuranceCredit - insuranceBet;
      } else {
        insuranceNet = -insuranceBet; // already deducted, nothing more happens
      }
    }

    State.setGameData(id, "bankroll", bankroll);
    if (bankroll > State.getHighestScore(id)) State.recordScore(id, bankroll);

    later(() => showResult(handResults, dealerVal.total, dealerBusted, netTotal + insuranceNet, insuranceNet), 300);
  }

  function showResult(handResults, dealerTotal, dealerBusted, netTotal, insuranceNet) {
    Audio.sfx(netTotal > 0 ? "win" : netTotal < 0 ? "lose" : "flip");
    const anyBlackjack = handResults.some((r) => r.outcome === "blackjack");
    const allLose = handResults.every((r) => r.outcome === "lose");
    const allPush = handResults.every((r) => r.outcome === "push");
    const headline = anyBlackjack && handResults.length === 1 ? "Blackjack!" : allLose ? "Dealer Wins" : allPush ? "Push" : "You Win";

    const handLines = handResults
      .map((r, i) => {
        const prefix = handResults.length > 1 ? `Hand ${i + 1}: ` : "";
        const outcomeLabel = r.outcome === "blackjack" ? "Blackjack" : r.outcome === "win" ? "Win" : r.outcome === "lose" ? "Lose" : "Push";
        return `${prefix}${r.total} \u2014 ${outcomeLabel}`;
      })
      .join("<br>");

    const netText = netTotal > 0 ? `+${netTotal} Chips` : netTotal < 0 ? `${netTotal} Chips` : "No Change";
    const busted = bankroll <= 0;

    const overlay = document.createElement("div");
    overlay.className = "end-overlay";
    overlay.innerHTML = `
      <div class="end-card">
        <h2 class="end-card__headline">${headline}</h2>
        <div class="end-card__stats">
          <div>${handLines}</div>
          <div>Dealer: ${dealerTotal}${dealerBusted ? " \u2014 Bust" : ""}</div>
          ${insuranceNet !== 0 ? `<div>Insurance: ${insuranceNet > 0 ? "+" : ""}${insuranceNet} Chips</div>` : ""}
          <div class="divider"></div>
          <div class="${netTotal >= 0 ? "highlight" : ""}">${netText}</div>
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
    mainBet = 0;
    phase = "betting";
    actionsEl.preDeal.hidden = false;
    actionsEl.inHand.hidden = true;
    dealBtn.disabled = false;
    clearBtn.disabled = false;
    updateActiveHighlight();
    renderBankrollAndBet();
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
