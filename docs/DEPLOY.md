# Deploy (demo first)

1. Rent a Linux server (VPS) and install Docker with the Compose plugin.
2. Point your domain's A record at the server. Open ports 80 and 443.
3. Upload this folder, then: `cp .env.example .env` and fill in DOMAIN and ADMIN_KEY
   (make a key with `openssl rand -hex 32`), plus LICENCE_NUMBER, UGX_PER_USD
   and your AGRO_DEPOSIT_ADDRESS_* values (your existing AGROTRADE env works as-is;
   GR_DEPOSIT_ADDRESS_* overrides if you ever want separate wallets). The app boots in live mode by default.
4. `docker compose up -d --build`
5. Open https://your-domain, register an account and try the solo games; weekly leagues are demo-mode until round outcomes are verified server-side.

Logs: `docker compose logs -f app`
Copy backups off the server regularly: `docker compose cp app:/app/data/backups ./backups`
Update: replace the files and run step 4 again. Data is kept. Never run `docker compose down -v`.

## Before going live
- Gaming licence confirmed with the regulator, including permission for crypto
- Server-run games deciding winners
- Real ID checks, admin two-factor login, password reset, winnings tax
- Independent security audit and a tested backup restore

## Admin console access (Render)

The admin console lives at `/admin` and authenticates with your `ADMIN_KEY`
exactly as set in the environment (16+ characters). If logins fail with
"Forbidden":

1. **Quotes** — if `ADMIN_KEY` was entered wrapped in quotes in the Render
   dashboard, the quotes are part of the value and no typed key will match.
   Remove them (the server now refuses to boot and explains this).
2. **IP allowlist** — if `AGRO_ADMIN_IPS` is set, only requests from those IPs
   are accepted. On Render the server trusts the proxy's `X-Forwarded-For`
   automatically (and sets `TRUST_PROXY` behaviour for you), so the allowlist
   must contain **your** public IP. On other hosts set `TRUST_PROXY=1` behind
   the proxy or the proxy's IP is seen instead and every login is rejected.
3. **Phrase** — if `AGRO_ADMIN_PHRASE` is set, the console shows a second
   field; the phrase must match too.
4. The exact rejection reason (IP not allowlisted / key mismatch / phrase
   mismatch) is always written to the server logs, so `Render → Logs` shows
   which check failed.
