# Uganda Arena — Skill-Stakes Gaming Platform (Uganda)

A solo skill-stakes gaming platform: players fund a wallet with crypto, stake
UGX on solo rounds against the built-in CPU (e.g. chess), and winners are paid
from the pot. Weekly competitive leagues add tiered play with prize pools.
Runs as a single Node.js service with a built-in SQLite database, behind Caddy
via Docker Compose.

> **Live mode is the default.** The app boots in real-money mode once
> `LICENCE_NUMBER` is set (see [docs/DEPLOY.md](docs/DEPLOY.md) for the full
> checklist). Set `REAL_MONEY=0` for demo credits only.

## Features

- **Wallet & ledger** — name-based accounts, crypto-only cashier, full transaction ledger
- **Solo stakes** — wagered rounds are played against the CPU: the stake is taken up front, a win pays 90% of the pot, a draw or cancel refunds (`/solo/*`)
- **Weekly leagues** — pick a league size (2/4/8/16) and pay the preset entry fee for your tier (Bronze 2,000 → Diamond 50,000 UGX); the season starts when the league fills and runs 7 days. Ranked by wins, speed of wins, streaks and engagement (activity bonus capped); the top 3 split the pot 50/30/20 after a 10% rake (2-player leagues pay 70/30), top finishers are promoted and the bottom relegated. Unfilled leagues expire after 48h with a full refund, and one active league per player. Wagered rounds and league entry are demo-only until game outcomes are verified server-side
- **Practice games** — self-contained browser games against the computer in `public/practice.html`
- **Crypto cashier (GREENROOM)** — USDT deposits with unique amount markers, on-chain confirmation checks, withdrawal holds, enhanced verification at UGX 100,000 and 15% winnings withholding tax (`src/payments/greenroom.js`)
- **Admin API** — key-protected `/admin/*` endpoints (verify users, resolve GR payments) with audit log; no in-app admin panel until the hardened admin console ships
- **Safety rails** — session throttling, self-exclusion, per-account login caps

## Project structure

```
.
├── src/
│   ├── server.js          API, wallet, solo rounds, leagues, admin endpoints
│   └── payments/          Crypto cashier
│       ├── chaincheck.js  Chain/RPC configuration and balance checks
│       └── greenroom.js   GREENROOM deposits, withdrawals, compliance and tax
├── public/                Frontend screens
│   ├── index.html         App entry (register/login, wallet, leagues, history)
│   ├── practice.html      Practice games (playable offline)
│   └── showcase.html      Animated motion showcase (Matatu, Omweso, Ludo, 8-ball)
├── tests/                 Node test-runner suite (npm test)
├── deploy/
│   └── Caddyfile          Reverse-proxy config (auto-HTTPS)
├── docs/
│   └── DEPLOY.md          Step-by-step go-live guide and REAL_MONEY checklist
├── Dockerfile             Container image (node:24-alpine, non-root)
├── docker-compose.yml     app + Caddy web server
├── .env.example           Required environment variables (copy to .env)
└── package.json           Scripts: start, test
```

## Quickstart (local)

Requires Node 24+ (22 works with the built-in SQLite flag enabled by the tests).

```bash
ADMIN_KEY=a-long-random-secret npm start
```

Then open <http://localhost:3000>.

## Run the tests

```bash
npm test
```

## Deploy

See [docs/DEPLOY.md](docs/DEPLOY.md). Short version:

```bash
cp .env.example .env   # fill in DOMAIN and ADMIN_KEY (openssl rand -hex 32)
docker compose up -d --build
```

## Configuration

| Variable | Purpose |
| --- | --- |
| `DOMAIN` | Public domain for Caddy auto-HTTPS |
| `ADMIN_KEY` | Secret key for admin endpoints (16+ characters, required) |
| `REAL_MONEY` | `1` = real money (default, licence required), `0` = demo credits |
| `LICENCE_NUMBER` | Gaming licence number, required when `REAL_MONEY=1` |
| `UGX_PER_USD` | Fallback USD/UGX rate — a live rate is fetched hourly (override source with `RATE_API_URL`) |
| `AGRO_DEPOSIT_ADDRESS_*` | Deposit addresses per chain (BEP20 / XLayer / SOL) — your existing AGROTRADE env works as-is; `GR_DEPOSIT_ADDRESS_*` overrides when both are set |
| `GR_DUST_MIN` / `GR_DUST_MAX` | Micro-USDT offset range per deposit (default 1–9999). When the deposit wallet is shared with AgroTrade, set disjoint ranges per app (e.g. 1–4999 here, 5000–9999 there) so auto-detect can never credit the other app's payment |
| `LEAGUE_DAYS` | League season length in days (default 7; 0 settles leagues as soon as they fill — test use) |

Never commit `.env` — it is already in `.gitignore`.

## Legal & responsible gaming

- Solo rounds are settled by the server the moment a round ends.
- Real money is the default and requires a licence, ID verification,
  admin key handling, and an independent security audit. Set `REAL_MONEY=0` for demo credits.
- Practice games are against the computer only.
