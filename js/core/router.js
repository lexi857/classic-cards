// Classic Cards — router.js
// Small, dependency-free screen/modal manager. Screens render into #app,
// modals (App Settings / Game Settings / In-Game Settings) render into
// #modal-root as bottom sheets layered on top.
//
// Navigation is driven entirely by data-action attributes in the markup
// (see ICONS/render* functions below) and a single delegated click
// listener — no per-button listeners to keep track of as screens grow.

import { State } from "./state.js";
import { Audio } from "./audio.js";
import * as CrazyEights from "../games/crazy-eights.js";
import * as Baccarat from "../games/baccarat.js";
import * as Blackjack from "../games/blackjack.js";
import * as Solitaire from "../games/solitaire.js";
import * as Speed from "../games/speed.js";
import * as FiveCardDraw from "../games/five-card-draw.js";
import * as TexasHoldem from "../games/texas-holdem.js";
import * as Rummy from "../games/rummy.js";
import * as GinRummy from "../games/gin-rummy.js";
import * as Hearts from "../games/hearts.js";
import * as Spades from "../games/spades.js";
import * as Euchre from "../games/euchre.js";

// Registry of games that have a real, playable module. Games not listed
// here fall back to the "coming soon" placeholder automatically — add
// a game by importing it above and adding one line here.
const GAME_MODULES = {
  [CrazyEights.id]: CrazyEights,
  [Baccarat.id]: Baccarat,
  [Blackjack.id]: Blackjack,
  [Solitaire.id]: Solitaire,
  [Speed.id]: Speed,
  [FiveCardDraw.id]: FiveCardDraw,
  [TexasHoldem.id]: TexasHoldem,
  [Rummy.id]: Rummy,
  [GinRummy.id]: GinRummy,
  [Hearts.id]: Hearts,
  [Spades.id]: Spades,
  [Euchre.id]: Euchre,
};

let currentGameHandle = null; // { unmount() } | null, for whatever's mounted in .game-table

export const GAMES = [
  { id: "crazy-eights", name: "Crazy Eights" },
  { id: "baccarat", name: "Baccarat" },
  { id: "blackjack", name: "Blackjack" },
  { id: "solitaire", name: "Solitaire" },
  { id: "speed", name: "Speed" },
  { id: "five-card-draw", name: "Five Card Draw" },
  { id: "texas-holdem", name: "Texas Hold\u2019em" },
  { id: "rummy", name: "Rummy" },
  { id: "gin-rummy", name: "Gin Rummy" },
  { id: "hearts", name: "Hearts" },
  { id: "spades", name: "Spades" },
  { id: "euchre", name: "Euchre" },
];

const ICONS = {
  gear: `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"></circle><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path></svg>`,
  close: `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>`,
  back: `<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>`,
};

let currentScreen = { name: "home", params: {} };
let currentModal = null; // { name, params } | null
let appEl, modalRootEl;

export function initRouter(rootSelector, modalRootSelector) {
  appEl = document.querySelector(rootSelector);
  modalRootEl = document.querySelector(modalRootSelector);

  document.addEventListener(
    "click",
    (e) => {
      Audio.unlock(); // first-tap audio unlock, harmless to call repeatedly

      // Tap on the dimmed backdrop (not the sheet itself) dismisses the modal.
      if (e.target === modalRootEl) {
        closeModal();
        return;
      }

      const el = e.target.closest("[data-action]");
      if (!el) return;
      handleAction(el);
    },
    true
  );

  document.addEventListener("change", (e) => {
    const toggleEl = e.target.closest("[data-toggle]");
    if (toggleEl) return handleToggle(toggleEl);

    const settingEl = e.target.closest("[data-game-setting]");
    if (settingEl) return handleGameSetting(settingEl);
  });

  window.addEventListener("popstate", (e) => {
    if (e.state) {
      unmountCurrentGame();
      currentScreen = e.state;
      renderScreen();
    }
  });

  renderScreen();
}

function handleAction(el) {
  const action = el.dataset.action;

  if (action === "nav") {
    navigate(el.dataset.screen, { ...el.dataset });
    if (el.dataset.closeModal) closeModal();
  } else if (action === "open-modal") {
    openModal(el.dataset.modal, { ...el.dataset });
  } else if (action === "close-modal") {
    closeModal();
  }
}

function handleToggle(el) {
  const key = el.dataset.toggle;
  if (key === "music") Audio.setMusicEnabled(el.checked);
  if (key === "soundEffects") Audio.setSfxEnabled(el.checked);
}

function handleGameSetting(el) {
  const gameId = el.dataset.game;
  const key = el.dataset.gameSetting;
  const module = GAME_MODULES[gameId];

  let value = el.value;
  if (el.type === "checkbox") {
    value = el.checked;
  } else if (!isNaN(Number(value)) && value.trim() !== "") {
    value = Number(value);
  }

  const current = State.getGameSettings(gameId, module?.defaultSettings || {});
  State.setGameSettings(gameId, { ...current, [key]: value });
  // Takes effect next time the game is (re)mounted — the round in
  // progress, if any, keeps running under the settings it started with.
}

export function navigate(screenName, params = {}, { replace = false } = {}) {
  unmountCurrentGame();
  currentScreen = { name: screenName, params };
  const historyState = currentScreen;
  if (replace) {
    history.replaceState(historyState, "");
  } else {
    history.pushState(historyState, "");
  }
  closeModal();
  renderScreen();
}

function unmountCurrentGame() {
  if (currentGameHandle?.unmount) currentGameHandle.unmount();
  currentGameHandle = null;
}

export function openModal(modalName, params = {}) {
  currentModal = { name: modalName, params };
  renderModal();
}

export function closeModal() {
  currentModal = null;
  renderModal();
}

function renderScreen() {
  appEl.innerHTML = screenTemplate(currentScreen.name, currentScreen.params);
  mountGameIfNeeded();
}

function renderModal() {
  if (!currentModal) {
    modalRootEl.innerHTML = "";
    modalRootEl.setAttribute("hidden", "");
    return;
  }
  modalRootEl.removeAttribute("hidden");
  modalRootEl.innerHTML = modalTemplate(currentModal.name, currentModal.params);
}

// ---------------------------------------------------------------
// Screens
// ---------------------------------------------------------------

function screenTemplate(name, params) {
  switch (name) {
    case "home":
      return renderHome();
    case "main-menu":
      return renderMainMenu(params);
    case "game":
      return renderGame(params);
    case "tour":
      return renderTour();
    default:
      return renderHome();
  }
}

function renderHome() {
  return `
    <div class="screen home-screen">
      <h1 class="app-title app-title--home">Classic Cards</h1>
      <img class="home-logo" src="assets/icons/logo.svg" alt="">
      <div class="home-actions">
        <button class="btn" data-action="nav" data-screen="main-menu" data-mode="single">Single Player</button>
        <button class="btn" data-action="nav" data-screen="main-menu" data-mode="multiplayer">Multiplayer</button>
        <button class="btn btn--ghost" data-action="nav" data-screen="tour">Classic Cards Tour</button>
      </div>
    </div>
  `;
}

function renderMainMenu(params) {
  const mode = params.mode || "single";
  const rows = GAMES.map(
    (g) => `
      <li class="game-row">
        <button class="btn" data-action="nav" data-screen="game" data-game="${g.id}" data-mode="${mode}">${g.name}</button>
        <button class="icon-btn" data-action="open-modal" data-modal="game-settings" data-game="${g.id}" data-game-name="${g.name}" aria-label="${g.name} settings">${ICONS.gear}</button>
      </li>`
  ).join("");

  return `
    <div class="screen">
      <div class="top-bar">
        <div class="top-bar__spacer"></div>
        <h2 class="app-title app-title--bar">Classic Cards</h2>
        <button class="icon-btn" data-action="open-modal" data-modal="app-settings" aria-label="App settings">${ICONS.gear}</button>
      </div>
      <ul class="game-list">${rows}</ul>
    </div>
  `;
}

function renderGame(params) {
  const game = GAMES.find((g) => g.id === params.game) || GAMES[0];
  const hasModule = !!GAME_MODULES[game.id];
  const tableInner = hasModule
    ? ""
    : `<p>${game.name} is coming soon.<br>This screen, its settings, and navigation are fully wired \u2014 the table and rules engine plug in here next.</p>`;

  return `
    <div class="screen game-screen">
      <div class="top-bar">
        <button class="icon-btn" data-action="nav" data-screen="main-menu" data-mode="${params.mode || "single"}" aria-label="Back to menu">${ICONS.back}</button>
        <h2 class="app-title app-title--bar">${game.name}</h2>
        <button class="icon-btn" data-action="open-modal" data-modal="in-game-settings" data-game="${game.id}" data-game-name="${game.name}" data-mode="${params.mode || "single"}" aria-label="In-game settings">${ICONS.gear}</button>
      </div>
      <div class="game-table" id="game-mount">${tableInner}</div>
    </div>
  `;
}

// Called after the game screen's HTML lands in the DOM — mounts the real
// game module (if one exists) into #game-mount.
function mountGameIfNeeded() {
  if (currentScreen.name !== "game") return;
  const game = GAMES.find((g) => g.id === currentScreen.params.game) || GAMES[0];
  const module = GAME_MODULES[game.id];
  if (!module) return;
  const mountEl = appEl.querySelector("#game-mount");
  if (!mountEl) return;
  currentGameHandle = module.mount(mountEl, { mode: currentScreen.params.mode || "single" });
}

function renderTour() {
  return `
    <div class="screen">
      <div class="top-bar">
        <button class="icon-btn" data-action="nav" data-screen="home" aria-label="Back">${ICONS.back}</button>
        <h2 class="app-title app-title--bar">Classic Cards Tour</h2>
        <div class="top-bar__spacer"></div>
      </div>
      <div class="game-table">
        <p>The guided tour lives here \u2014 coming soon.</p>
      </div>
    </div>
  `;
}

// ---------------------------------------------------------------
// Modals
// ---------------------------------------------------------------

function modalTemplate(name, params) {
  switch (name) {
    case "app-settings":
      return renderAppSettings();
    case "game-settings":
      return renderGameSettings(params);
    case "in-game-settings":
      return renderInGameSettings(params);
    default:
      return "";
  }
}

function renderAppSettings() {
  const { music, soundEffects } = State.app;
  return `
    <div class="modal-sheet">
      <div class="top-bar">
        <div class="top-bar__spacer"></div>
        <h2 class="app-title app-title--bar">App Settings</h2>
        <button class="icon-btn" data-action="close-modal" aria-label="Close">${ICONS.close}</button>
      </div>
      <div class="settings-list">
        <div class="setting-row">
          <span class="setting-row__label">Music</span>
          <label class="toggle">
            <input type="checkbox" data-toggle="music" ${music ? "checked" : ""}>
            <span class="toggle__track"></span>
            <span class="toggle__thumb"></span>
          </label>
        </div>
        <div class="setting-row">
          <span class="setting-row__label">Sound Effects</span>
          <label class="toggle">
            <input type="checkbox" data-toggle="soundEffects" ${soundEffects ? "checked" : ""}>
            <span class="toggle__track"></span>
            <span class="toggle__thumb"></span>
          </label>
        </div>
      </div>
      <div class="modal-actions">
        <button class="btn" data-action="nav" data-screen="home" data-close-modal="true">Return To Home</button>
      </div>
    </div>
  `;
}

function renderGameSettings(params) {
  const module = GAME_MODULES[params.game];
  const body = module
    ? module.renderSettings(State.getGameSettings(params.game, module.defaultSettings))
    : `<p class="settings-empty-note">
        ${params.gameName || "This game"}'s options \u2014 input method, AI difficulty,
        and house rules \u2014 plug in here once the game module is built.
        Official rules apply by default.
      </p>`;

  return `
    <div class="modal-sheet">
      <div class="top-bar">
        <div class="top-bar__spacer"></div>
        <h2 class="app-title app-title--bar">Game Settings</h2>
        <button class="icon-btn" data-action="close-modal" aria-label="Close">${ICONS.close}</button>
      </div>
      ${body}
    </div>
  `;
}

function renderInGameSettings(params) {
  const gameName = params.gameName || "Game";
  const mode = params.mode || "single";
  return `
    <div class="modal-sheet">
      <div class="top-bar">
        <div class="top-bar__spacer"></div>
        <h2 class="app-title app-title--bar">${gameName}</h2>
        <button class="icon-btn" data-action="close-modal" aria-label="Close">${ICONS.close}</button>
      </div>
      <div class="modal-actions">
        <button class="btn btn--ghost">How To Play</button>
        <button class="btn btn--ghost">Tutorial</button>
        <button class="btn" data-action="open-modal" data-modal="game-settings" data-game="${params.game}" data-game-name="${gameName}">Game Settings</button>
        <button class="btn" data-action="nav" data-screen="main-menu" data-mode="${mode}" data-close-modal="true">Return To Menu</button>
        <button class="btn btn--ghost" data-action="nav" data-screen="home" data-close-modal="true">Return To Home</button>
      </div>
    </div>
  `;
}
