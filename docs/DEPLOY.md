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
