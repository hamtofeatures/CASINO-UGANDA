# Uganda Arena — Skill-Stakes Gaming Platform (Uganda)

A peer-to-peer skill-stakes gaming platform: players fund a wallet, stake UGX on
practice-style matches (e.g. chess), and winners are paid from the stake pot.
Runs as a single Node.js service with a built-in SQLite database, behind Caddy
via Docker Compose.

> **Live mode is the default.** The app boots in real-money mode once
> `LICENCE_NUMBER` is set (see [docs/DEPLOY.md](docs/DEPLOY.md) for the full
> checklist). Set `REAL_MONEY=0` for demo credits only.

## Features

- **Wallet & ledger** — phone-number accounts, deposit/withdraw requests, full transaction ledger
- **Matches** — create/join matches with a UGX stake, both players report results, admin resolves disputes (winner pays ~90% to the pot winner)
- **Practice games** — self-contained browser games against the computer in `public/practice.html`
- **Crypto deposits** — on-chain deposit checking across BNB Chain, X Layer, Solana, Ethereum, Polygon and Arbitrum (`src/payments/`)
- **Admin console** — approve deposits/withdrawals, verify users, resolve disputes, with audit log
- **Safety rails** — session throttling, daily loss limits, self-exclusion, age checks (18+)

## Project structure

```
.
├── src/
│   ├── server.js          API, wallet, matches, admin endpoints
│   └── payments/          On-chain deposit verification
│       ├── chaincheck.js  Chain/RPC configuration and balance checks
│       └── deposits.js    Deposit crediting flow
├── public/                Frontend screens
│   ├── index.html         App entry (register/login, wallet, matches)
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
| `AGRO_DEPOSIT_ADDRESS_*` | Deposit addresses per chain (BEP20 / XLayer / SOL) |

Never commit `.env` — it is already in `.gitignore`.

## Legal & responsible gaming

- Match winners are self-reported; admin resolution is the fallback.
- Real money is the default and requires a licence, ID verification,
  admin key handling, and an independent security audit. Set `REAL_MONEY=0` for demo credits.
- Practice games are against the computer only.
