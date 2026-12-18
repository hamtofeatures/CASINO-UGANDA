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
| `GR_EVM_XPUB` (or `AGRO_EVM_XPUB`) | Watch-only BIP32 xpub — gives every player their **own deposit address** (`m/0/{playerId}`) on all EVM networks; deposits are credited by recipient address. Set this and you no longer need shared deposit addresses for EVM assets. Solana still needs `AGRO_DEPOSIT_ADDRESS_SOL` / `GR_DEPOSIT_ADDRESS_SOL` |
| `GR_TREASURY_ADDRESS` | Treasury wallet that receives the swept 15% winnings withholding and house fees. The admin queue (`GET /admin/gr` → `treasury`) tracks the running total owed |
| `GR_HOT_EVM_KEY` (or `AGRO_HOT_EVM_KEY`) | EVM hot-wallet private key — **automatic withdrawals**: EVM payouts that pass the compliance gate are signed and broadcast instantly as ERC-20 transfers from the hot wallet (Solana stays in the manual review queue). Unset = payouts wait for operator approval as before. Give the hot wallet a small float only |
| `GR_MIN_WITHDRAWAL_UGX` | Minimum withdrawal (default 5,000 UGX). Withdrawals also unlock only after the account has made a deposit and played a wagered round |
| `GR_SIGNUP_BONUS` | Sign-up bonus credited on registration (default 2,000 UGX; 0 disables) |
| `GR_DUST_MIN` / `GR_DUST_MAX` | Micro-USDT offset range for shared-wallet deposits (default 1–9999). Partition disjoint ranges between GREENROOM and AgroTrade when sharing one wallet (e.g. 5000–9999 here, 1–4999 there) |
| `GR_DUST_MIN` / `GR_DUST_MAX` | Micro-USDT offset range per deposit (default 1–9999). When the deposit wallet is shared with AgroTrade, set disjoint ranges per app (e.g. 1–4999 here, 5000–9999 there) so auto-detect can never credit the other app's payment |
| `AGRO_WALLET_NETWORKS` | Comma-separated network whitelist (e.g. `USDT-BEP20,USDT-SOL`) — every unlisted network is disabled for deposits, verification and withdrawals; unset = all supported networks |
| `AGRO_*_RPC`, `AGRO_MIN_CONFIRMATIONS`, `AGRO_AUTO_DETECT` | Chain RPC endpoints, per-chain confirmation floor, and auto-detect of incoming deposits — all read from your existing AGROTRADE env |
| `TRUST_PROXY` | `1` behind Caddy/Render: per-IP throttling then trusts `cf-connecting-ip` / `X-Forwarded-For`; without it those headers are ignored so clients cannot spoof IPs |
| `AGRO_ADMIN_IPS` | Comma-separated IP allowlist for `/admin/*` endpoints (set `TRUST_PROXY=1` so the real client IP is known behind a proxy) |
| `AGRO_ADMIN_PHRASE` | Optional second admin factor — admin requests must also send an `x-admin-phrase` header |
| `AGRO_AUDIT_WEBHOOK` | Every admin POST is mirrored to this URL as JSON (fire-and-forget, 5s timeout) in addition to the local audit table |
| `AGRO_BACKUP_KEY` | When set, DB backups are encrypted with AES-256-GCM (`.db.enc`); decrypt with `node scripts/decrypt-backup.js <file> <key>` |
| `R2_ENDPOINT` / `R2_BUCKET_NAME` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_REGION` / `R2_ACCOUNT_ID` / `R2_API_TOKEN` / `R2_ACCESS_KEY` | When endpoint + bucket + keys are set, every backup is also uploaded off-site to that Cloudflare R2 bucket (S3 SigV4, best-effort) |
| `LEAGUE_DAYS` | League season length in days (default 7; 0 settles leagues as soon as they fill — test use) |

Reserved from the AgroTrade env: `AGRO_SSE_PER_IP` (no SSE endpoints here), `NEON_DATABASE_URL` (this app uses SQLite via `node:sqlite`, not Postgres). `AGRO_EVM_XPUB` (per-player deposit addresses, see `GR_EVM_XPUB`) and `AGRO_HOT_EVM_KEY` (automatic withdrawal broadcasts, see `GR_HOT_EVM_KEY`) are now consumed.

Never commit `.env` — it is already in `.gitignore`.

## Legal & responsible gaming

- Solo rounds are settled by the server the moment a round ends.
- Real money is the default and requires a licence, ID verification,
  admin key handling, and an independent security audit. Set `REAL_MONEY=0` for demo credits.
- Practice games are against the computer only.
