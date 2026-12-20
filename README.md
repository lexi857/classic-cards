# Classic Cards

A progressive web app for playing classic card games offline, solo against AI,
or online with friends. No build step, no framework, no dependencies — plain
HTML/CSS/JS so it stays simple to maintain from a phone.

## What's here right now

The foundation, plus **all twelve games, fully playable**:

- Home screen → Single Player / Multiplayer / Classic Cards Tour
- Main menu → all 12 games listed, each with its own settings gear icon
- **Crazy Eights** — full rules engine, 3-tier AI, house rules, both input methods, round/game scoring exactly matching the spec's win/lose screens
- **Baccarat** — full Punto Banco engine: multi-deck shoe, the official Banker third-card draw table, chip betting, bankroll persistence
- **Blackjack** — full engine: hit/stand/double/split (one split, split Aces get exactly one card each)/insurance, dealer plays the fixed official rule (stands on all 17s by default, optional "hits soft 17" house rule), 3:2 blackjack payout
- **Solitaire (Klondike)** — full tableau/foundation/stock/waste engine, both input methods (tap-to-select or real drag-and-drop), Draw 3/Draw 1, redeal limits, scoring, win detection, Auto Move helper. No opponent and no forced loss, so its win screen (Score/Moves/Time/Highest Score) necessarily looks different from the 2-player games — see the note below.
- **Speed** — real-time, no-turns racing game: a central game loop (not a turn state machine) drives continuous legality checks, AI reaction-time-based play, and the "frozen" deadlock-break mechanic. Both input methods supported; round/game scoring reuses the Crazy Eights format since Speed has a real opponent.
- **Five Card Draw** — heads-up poker: ante, fixed-limit betting (check/bet/call/raise/fold), discard-and-draw, showdown via a shared poker hand evaluator (`js/core/poker-hand.js`).
- **Texas Hold'em** — heads-up poker: blinds (not an ante), the real heads-up positional rule (button acts first preflop, last on every street after), flop/turn/river community cards, showdown using best-5-of-7 via the same shared evaluator.
- **Rummy** — melds (sets of 3-4) and runs (3+ consecutive, same suit), lay-offs onto any existing meld, turn-based AI. No betting — reuses Crazy Eights' turn-based AI contract and round/game scoring pattern directly.
- **Gin Rummy** — melds stay hidden until someone knocks or goes Gin; full official scoring including the undercut penalty and Gin's no-lay-off rule. Uses a shared optimal deadwood-minimizing solver (`js/core/meld-logic.js`, shared with Rummy) rather than a heuristic, since Gin Rummy's scoring depends on finding the *true* best arrangement, not just a good one.
- **Hearts** — the first genuine 4-player game (you plus 3 AI seats: Left, Top, Right, arranged exactly as requested). Full passing rotation (left/right/across/hold), follow-suit and first-trick safety rules, hearts-broken tracking, and shoot-the-moon scoring. Lower score wins, so its end-game screen and personal-best tracking are inverted from every other game — see the note below.
- **Spades** — 4-player partnership trick-taking (You + Top vs. Left + Right, partners sitting across, matching Hearts' seating). Adds bidding on top of Hearts' foundation: every player bids a trick count (or Nil) before play, spades are always trump and can't be led until broken, and scoring tracks partnership bids, overtrick "bags" (every 10 bags costs 100 points), and nil bonuses/penalties. Higher score wins, unlike Hearts.
- **Euchre** — 4-player partnerships on a 24-card deck (9 through Ace) with trump chosen fresh every hand: two bidding rounds (order up the turned-up card, or name another suit), dealer pickup and discard, right and left bowers, going alone (partner sits out, 4 points for a lone march), and euchre penalties. Plays to 10 (or 5).
- Every other game screen shell → placeholder table, wired to in-game settings
- App Settings, Game Settings (per-game where built, generic placeholder otherwise), and In-Game Settings bottom sheets
- Settings + bankroll persistence (localStorage) for music/SFX toggles and each game's own settings/data
- A shared, correct 52-card deck module (`js/core/deck.js`)
- A shared poker hand evaluator (`js/core/poker-hand.js`), exhaustively unit-tested — 21 checks for `evaluateHand` (every category, tricky tiebreaks, the Ace-low "wheel" straight) plus 6 more for `bestHand`'s best-5-of-7 logic
- A shared meld/run/optimal-arrangement module (`js/core/meld-logic.js`), unit-tested including the tricky case of splitting a 4-of-a-kind to enable a run when that lowers deadwood further
- A shared AI contract enforcing fair play + difficulty + no hidden info (`js/core/ai-core.js`), used by Crazy Eights, Speed, and Rummy — the betting games (Baccarat, Blackjack, Five Card Draw, Texas Hold'em), Solitaire, and Hearts don't use it directly, since the house's play is fixed by official rule, betting/trick-taking decisions are a different shape of AI contract, or there's no opponent at all
- Service worker for full offline support of the app shell
- PWA manifest so it can be added to your home screen

### A note on chips/bankroll

Your original spec didn't mention betting, but Baccarat, Blackjack, Five Card Draw, and Texas Hold'em are traditionally chip-betting games. I added a virtual, no-real-money chip/bankroll system (`State.getGameData`/`setGameData` in `js/core/state.js`) that persists per game.

### A note on Solitaire's win screen

Your spec's win/lose screen examples (Crazy Eights) assume a 2-player match — "Opponent Score" etc. Solitaire has no opponent, so its win screen shows Score, Moves, and Time instead, plus the same "Highest Score" personal-best pattern used everywhere else. There's also no forced "loss" screen — you can always start a new game from the table.

### A note on Speed's rules

There's no single official tournament rulebook for Speed the way Blackjack or Baccarat have one — the details vary by source. I implemented a widely-played variant: 5-card hand + 21-card private stock per player, two shared center piles, King-Ace adjacency by default, and a "frozen" deadlock resolved by both players flipping a fresh stock card onto their own pile. This is documented in the in-app Game Settings description.

### A note on the poker games' betting

Both poker games use fixed-limit betting (every bet/raise is one configurable unit, capped raises per street) rather than freeform no-limit sizing — keeps the UI to a few buttons instead of needing a bet-sizing control. Five Card Draw uses a simple ante; Texas Hold'em uses real blinds with the correct heads-up positional rule, since that's how each game is traditionally structured. Both documented in their in-app Game Settings descriptions.

### A note on Hearts

Hearts is the first true 4-player game — every other game so far has been heads-up. Since lower score wins in Hearts (the opposite of every other game in the app), its "personal best" tracking uses a dedicated lowest-score concept (`bestScore` in game data) rather than the shared "highest score" pattern everything else uses. AI opponents play defensively (avoiding points) rather than attempting to shoot the moon themselves — a real Hearts expert sometimes deliberately goes for all 26 points, but modeling that risk/reward tradeoff well was out of scope here.

## File structure

```
index.html          entry point
manifest.json        PWA install config
sw.js                offline caching
css/
  core.css           screens, layout, buttons, typography
  cards.css           card rendering + motion (used once games are built)
js/
  main.js             boots the router
  core/
    router.js          screen + modal navigation
    state.js            settings & save data (localStorage)
    audio.js             music/SFX manager
    deck.js               shared card deck logic
    ai-core.js             shared AI rules
  games/                one file per game — currently empty, see games/README.md
assets/
  icons/               logo.svg, icon.svg
  audio/                drop music/SFX files here, see audio/README.md
  cards/                (reserved — current build renders cards with CSS, not images)
```

## Previewing on your phone

Since this has no build step, any static file server works. From Claude Code:

```
python3 -m http.server 8080
```

then open `http://localhost:8080` in your phone's browser. Or use any
"static server" app from your app store pointed at this folder.

## Publishing to GitHub Pages (free hosting)

1. Create a new GitHub repo named `classic-cards` (or anything you like).
2. Push everything in this folder to the repo's default branch.
3. In the repo's Settings → Pages, set the source to that branch, root folder.
4. Your app will be live at `https://<your-username>.github.io/classic-cards/`.

## Multiplayer (not wired up yet)

The plan is Firebase Realtime Database or Firestore, free tier — it's the
best fit for both public matchmaking and private rooms without you running
a server. That gets added once single-player games exist to play while
waiting for an opponent.

## Build order

Following your requested order: Baccarat ✅, Blackjack ✅, Solitaire ✅, Speed ✅,
Five Card Draw ✅, Texas Hold'em ✅, Rummy ✅, Gin Rummy ✅, Hearts ✅, Spades ✅, Euchre ✅ — all twelve games are built.

1. ~~One game end-to-end (Crazy Eights)~~ — done, proved out the table/animation/AI/settings pattern.
2. ~~Baccarat~~ — done, proved out the chip-betting pattern (no AI opponent, fixed house rules).
3. ~~Blackjack~~ — done, reused the chip-betting pattern plus real player decisions (hit/stand/double/split/insurance).
4. ~~Solitaire~~ — done, proved out the no-opponent/no-betting single-player pattern, plus real drag-and-drop.
5. ~~Speed~~ — done, proved out real-time no-turns play (a central game loop instead of a turn state machine).
6. ~~Five Card Draw~~ — done, combined chip betting with a real decision-making AI opponent, and introduced the shared poker hand evaluator.
7. ~~Texas Hold'em~~ — done, extended the evaluator to best-5-of-7 and implemented the real heads-up positional betting rule (button first preflop, last postflop).
8. ~~Rummy~~ — done, back to turn-based/no-betting play; reused Crazy Eights' AI contract and round/game scoring pattern directly.
9. ~~Gin Rummy~~ — done, reused Rummy's meld logic (extracted to a shared module) plus a new optimal deadwood-minimizing solver for correct knock/gin/undercut scoring.
10. ~~Hearts~~ — done, the first true 4-player game (3 AI seats instead of 1), full passing rotation, and lower-score-wins scoring.
11. ~~Spades~~ — done, reused Hearts' seating/turn-order pattern with bidding, trump, and partnership scoring added on top.
12. ~~Euchre~~ — done, the last game: partnerships, a 24-card deck, two-round trump bidding, bowers, and going alone.
12. Repeat for the rest, reusing whichever pattern fits.
13. Multiplayer (Firebase) once more games work standalone.
14. Tour screen, How To Play / Tutorial content per game.
15. Real audio assets.
16. ~~PNG app icons~~ — done: `apple-touch-icon.png` for iOS plus 192/512px icons in the manifest.

### A note on Spades

Spades reuses Hearts' 4-seat layout and turn-order machinery, but adds fixed partnerships (You and Top vs. Left and Right) and bidding. AI opponents estimate their own bid from hand strength, play defensively when their team has already made its bid, and a Nil-bidding AI always plays its lowest legal card to avoid winning tricks. Not implemented: Blind Nil (bidding before seeing your cards) and explicit nil-protection play from the nil bidder's partner — both are advanced conventions that would add real complexity for relatively little gain in a casual game.

### A note on Euchre

Euchre reuses the Hearts/Spades seating and turn machinery, with a 24-card deck, a two-round trump-bidding phase, and the bower rules (the Jack of the same colour as trump counts as trump, not as its printed suit — so it only has to follow suit when trump is led). Going alone and the official "throw the hand in if everyone passes twice" rule are on by default; "Stick the Dealer" is available as a house rule. Not implemented: the "defend alone" variation and more exotic bidding variants (like loner-only bids). AI bidding is a hand-strength estimate that sees only its own cards and the public turned-up card.

## Publishing and updating from a phone (no computer needed)

1. Make a free GitHub account, then create a **public** repository named `classic-cards` (GitHub Pages is free for public repos). Leave "Add a README" unchecked.
2. Unzip this project in your phone's Files app. In the new empty repo tap "uploading an existing file", pick the 4 root files (`index.html`, `manifest.json`, `sw.js`, `README.md`), and commit.
3. GitHub's web upload puts files in whatever folder you're viewing and can't pick folders on a phone, so create each folder first: **Add file → Create new file**, type `css/keep.txt` (the slash makes the folder), put any text in it, commit. Do the same for `js/core/keep.txt`, `js/games/keep.txt`, and `assets/icons/keep.txt`. Then open each folder and **Add file → Upload files** with that folder's files from the unzipped project (`js/main.js` goes in `js/`).
4. **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch `main`, folder `/ (root)` → Save.** After a minute or two the site is live at `https://YOUR-USERNAME.github.io/classic-cards/`.
5. Open it on your phone, then Share → Add to Home Screen (iPhone, in Safari) or ⋮ → Install app / Add to Home screen (Android, in Chrome). Open it once while online so it can cache itself, and it works offline after that.

**To update:** upload the changed files into the same folders (same names replace the old ones). Then change the version number in `CACHE_NAME` near the top of `sw.js` (for example `classic-cards-v2`) — the app is cache-first, so without that bump your phone keeps showing the old version.
