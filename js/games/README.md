# Game modules

Each game gets exactly one file here (e.g. `crazy-eights.js`), and stays fully
self-contained: it never reaches into another game's file, and other games
never reach into it. Shared logic belongs in `js/core/` instead.

A game module should:
1. Import shared primitives from `../core/deck.js` (cards/shuffle/deal) and
   `../core/ai-core.js` (AI contract) rather than reimplementing them.
2. Read/write its own settings via `State.getGameSettings("game-id", defaults)`
   / `State.setGameSettings(...)` — see `js/core/state.js`.
3. Default to official rules; anything optional (house rules, variants,
   input method, AI difficulty) is exposed through Game Settings only.
4. Render cards using the `.card` / `.card__face` / `.card__back` classes
   in `css/cards.css`, and only ever move them via CSS transform/position
   changes — never add/remove a card node to fake movement.
5. Register itself with the router's game screen (see `renderGame` in
   `js/core/router.js`) once it's ready to replace the "coming soon" state.

Build one game end-to-end before starting the next — that's what keeps this
from turning into the tangle you're moving away from.
