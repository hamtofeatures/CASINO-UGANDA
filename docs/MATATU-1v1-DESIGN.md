# MATATU ARENA 1v1 — Design Document

Two-player, server-authoritative Matatu duels: matchmaking, best-of-three
matches under server-controlled timers, four room categories, progression
stats, and licence-gated cash entries — built on the existing single Node.js
service and SQLite database.

## Confirmed decisions

| Decision | Choice |
|---|---|
| Card rules | Customised Matatu — the ruleset already live in `public/practice.html` (44-card deck, A = wild, stackable 2/3 penalties, bonus 7) |
| 3D environment | Modern gaming lounge — clean neon/LED table, esports styling on the app's emerald-and-gold palette |
| Match format | Best of 3 — first to two game wins takes the duel |

---

## 1. Rules engine (server-authoritative)

The engine lives in a new `src/matatu.js`, invoked only by the server. The
client never sends game state — only intents (`{ type: 'play', card: i }`,
`{ type: 'draw' }`, `{ type: 'suit', s }`). The server validates every intent
against the state it owns, applies it, and returns the resulting public view.

### Deck

- 4 suits (♠ ♥ ♦ ♣) × 11 ranks (A, 2, 3, 5, 6, 7, 8, 9, J, Q, K) = **44 cards**
  — exactly the practice game's deck (no 4s or 10s).
- Shuffle with `crypto.randomBytes` Fisher–Yates on the server.
- Deal 5 cards per player per game; flip one starter card to the discard pile.
  If the starter is a 2 or 3, reshuffle (the first move of a game is never a
  penalty); if it is an A, the dealer's opponent names the starting suit.

### Legal moves

Pending state is `penalty` (int, 0 by default) and `suit` (the active suit,
which differs from the top card's suit after a wild Ace).

| Situation | Legal moves |
|---|---|
| `penalty > 0` | Play a 2 (adds 2) or 3 (adds 3); otherwise draw the full penalty and reset it |
| `penalty = 0` | Play an Ace (wild — then name a suit), a card matching the active suit, or a card matching the top card's rank |
| No legal move (or by choice) | Draw 1 card from the deck; turn passes unless the drawn card is instantly playable **— not playable in v1: drawing always ends the turn** (matches the practice game and keeps the engine simple) |

- **7 (bonus):** after playing a 7 the same player plays again.
- **A (wild):** the player names the new suit in the same intent
  (`{ type: 'play', card: i, suit: '♥' }`) — no separate waiting state, which
  removes the UI race the CPU game has.
- **2 / 3 stacking:** penalties accumulate across consecutive plays by either
  player; a player holding a 2 or 3 may stack it and pass the bigger penalty on.
- **Empty deck:** shuffle the discard pile (minus the top card) to form a new
  deck. The 44-card pool makes running out rare.
- **Winning a game:** the first player to play their last card wins the game
  ("Matatu!"). The final card may be any legal card, including a penalty card
  (the penalty dies with the game).

### Best of 3

- Game 1: P1 starts. Game 2: P2 starts. Game 3: coin flip on the server.
- First to 2 game wins wins the match. Scores, per-game starters and results
  are recorded in `matches.state.games[]`.

---

## 2. Timers (server-controlled)

All deadlines are stored as epoch millis in SQLite and enforced by a 1-second
server sweep (same pattern as the existing 60s GREENROOM scan interval). The
client timer is cosmetic only.

| Setting | Value | Notes |
|---|---|---|
| Turn countdown | **30s** | 15s: timer turns amber; 5s: pulse animation + warning sound (client-side presentation of the same server deadline); 0: server applies the timeout rule |
| Timeout rule | Auto-draw | Server draws for the player (taking the pending penalty if any). Two consecutive timeouts = match forfeit. Playing a card resets the counter. |
| Opponent search | **60s** | Unmatched queue entries expire and refund automatically |
| Match limit | 5m Quick / 15m Standard / 30m Extended | Chosen per room, stored on the match |
| Match-limit resolution | Published rule | If the match limit hits mid-game: fewest cards wins that game; tie or zero games decided → match is a draw and the stake is split (rake refunded). The match never awards an arbitrary win. |
| Reconnection window | **5m** | A disconnected player's turn timer keeps running; if they are absent at a deadline the timeout rule applies, and their match is forfeited only after the 5-minute window with the opponent ahead on cards |

---

## 3. Match flow

```
find/queue → confirm → prep → play (×3 games) → settle
```

1. **Matchmaking** — `POST /matatu/queue { room, format }`. Casual and ranked
   match on room + format; private rooms use `POST /matatu/room` (6-char code)
   and `POST /matatu/room/join { code }`. v1 rating bands ±200 once ratings
   exist; v1 also gains rematch-last-opponent and challenge-by-player-id.
2. **Entry confirmation** — both players see room type, format, entry amount,
   rake and prize before committing. Free rooms require nothing; cash rooms
   reserve entry from the ledger (existing `stake` post pattern) before the
   match can start.
3. **Preparation (server)** — confirm both entries, shuffle, deal, starter
   card, first player; set `turn_deadline`; mark match `playing`.
4. **Play** — `POST /matatu/move` validates turn, deadline and legality; the
   response is the caller's private view (their hand) plus the public view.
   `GET /matatu/state` (1–2s polling, upgrading to SSE later) returns only
   what that player may see: opponent's hand is **always a count, never cards**.
5. **Win** — engine declares a game win; matches continue until 2 wins.
6. **Settlement** — on match end: winner takes pot minus the existing 10% rake
   (`90%` split already used by `/match/forfeit`); draws split the pot with
   rake refunded; ratings/XP updated; every move is appended to
   `match_actions` for disputes and replays.

---

## 4. Room categories

| Room | Entry | Stake | Ranking | Ships in |
|---|---|---|---|---|
| Casual Duel | Free | none | XP only | Phase 1 |
| Ranked Duel | Free | none | rating + leaderboard | Phase 4 |
| Private Duel | Free (room code) | none | none; host picks format + timer prefs | Phase 2 |
| Tournament Duel | scheduled brackets | — | standings | Phase 5 |
| Cash Duels | 100 / 500 / 1,000 / 5,000 UGX tiers | reserved before start | rating | **Phase 6 — behind `LICENCE_NUMBER`, disabled until regulatory clearance** |

Cash rooms reuse the existing `REAL_MONEY`/`LICENCE_NUMBER` gate: without a
licence the routes return 403 exactly like GREENROOM's. Entries display amount,
fee (10% rake) and prize (90% of pot) before commitment. Financial protection
is inherited from the existing ledger: deposit/withdraw records, entry
reservations (`stake` posts), refunds, transaction history, daily spending
controls, verification thresholds, dispute audit trail. No game interface can
transfer or alter a balance directly — the only paths are the audited ledger
posts.

---

## 5. Gameplay screen (modern gaming lounge)

Built with the existing CSS-3D card fan (`mat-fan` in `practice.html`), lifted
into the duel screen with WebGL-quality presentation via CSS transforms first;
a Three.js table (the `showcase.html` path already ships a 3D Matatu scene)
replaces it in Phase 3.

- **Top:** opponent avatar + username (existing 12-avatar system), hidden-hand
  back-card fan with live count, connection dot (poll-age based).
- **Centre:** neon LED table edge; discard pile (stacked, last card face up,
  slight random rotation per play), draw pile with count, turn-direction
  indicator, active-suit badge (critical after a wild Ace), match timer +
  format.
- **Bottom:** your avatar/name, your hand as a selectable fan (≥56px card
  height on phones), draw button when no legal move, "MATATU!" call button on
  your last card.
- **Special-card effects (v1, CSS):** 2/3 → red penalty pulse + stack counter
  on the discard; A → suit picker ring; 7 → gold glow + "go again" banner.
- **Side:** score pips (best-of-3 dots), remaining match time, sound toggle,
  settings, report opponent (creates a `disputes` row).

Card motion (Phase 3 spec): cards slide from the fan with a rotate+translate
transition (~220ms cubic-bezier), stack onto the discard with a random ±4°
landing rotation, draws fly from the deck and flip on arrival, and the starter
card flips when dealt. Sound: existing `sfx.card()` plus new deal/win/timeout
cues.

---

## 6. Progression

`player_profiles` (one row per user): level (XP curve), games, wins, losses,
win %, current streak, best rating, duels by room, reputation (reports upheld
vs matches played). Skill rating (Elo, start 1000, K=32) is stored and
displayed **separately** from wallet balance — spending can never move it.
The profile screen reuses the existing avatar picker.

---

## 7. Technical structure — mapped to this codebase

The brief proposes Unity/Blender/C#/Neon/Redis. This app is a single Node.js
service with SQLite, and the design keeps that (one deployable, no new
infrastructure) for Phases 1–5; a native Unity client would be a Phase 6+
rebuild, not a prerequisite.

| Brief component | This codebase |
|---|---|
| Backend authoritative engine | `src/matatu.js` (pure functions over a state object) + routes in `src/server.js` |
| Live communication | `GET /matatu/state` polling now; SSE channel later (Node has no WS dependency today) |
| Database | SQLite tables below |
| Matchmaking | `matatu_queue` rows + the 1s server sweep (Redis-grade features not needed at this scale) |
| Timers | `matches.turn_deadline` / `matches.ends_at` + 1s sweep |
| Auth | existing session tokens |
| Payments | existing GREENROOM cashier + ledger, licence-gated |
| Admin | existing key-protected `/admin/*` + audit log |
| 3D | CSS-3D first, Three.js table from `showcase.html` in Phase 3 |

### Tables (SQLite)

Existing and reused: `users`, `matches` (state/turn/winner columns already
present), `ledger`. New:

- `matatu_queue(player, room, format, rating, joined_at)` — matchmaking pool
- `matatu_rooms(code, host, format, turn_s, match_min, status)` — private rooms
- `player_profiles(user PK, xp, level, rating, wins, losses, streak, best_rating, rep)`
- `match_actions(match, seq, player, action, state_after, at)` — every move, dispute + replay trail
- `disputes(id, match, reporter, reason, status, resolution)` — ties into admin API
- `matches` gains columns: `room`, `format`, `ends_at`, `turn_deadline`, `timeout_streak`

`matches.state` (JSON, server-owned) holds the full engine state: hands per
player (never sent wholesale to clients), deck, discard, suit, penalty, game
number, per-game results, starter alternation.

### Authoritative-server rules

- The server owns the deck, both hands, legality, timers and results; clients
  render views they are given.
- Every route re-validates turn + deadline + room membership; state transitions
  run inside `BEGIN IMMEDIATE` like all money paths.
- A move that arrives after its deadline is rejected; the sweep has already
  applied the timeout rule.
- Result verification is inherent: the engine declares wins, the client cannot.

---

## 8. Roadmap

| Phase | Deliverable |
|---|---|
| 1 | Rules engine (`src/matatu.js`) + Bo3 duel on the 2D fan screen, casual rooms, free play |
| 2 | Server timers (30s turns, match limits, timeout auto-draw, forfeit), private rooms with codes, reconnection handling, queue expiry + refunds |
| 3 | Modern-lounge 3D table + card animations (Three.js path) + sound design |
| 4 | Elo rating, leaderboards, player profiles, rematch/challenge |
| 5 | Tournaments: brackets, scheduled rounds, standings, dispute console in `/admin.html` |
| 6 | Cash duels behind `LICENCE_NUMBER` + regulatory sign-off; native clients evaluated here |

Each phase keeps the suite green (`npm test`) with engine unit tests from
Phase 1 (deck, legality, penalty stacking, wild-A suit, Bo3 flow, timeout
forfeits).
