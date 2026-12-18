// GREENROOM's own crypto payment system — independent of AgroTrade.
// Deposit engine (address + on-chain verification), withdrawal engine
// (holds, verification trigger, admin broadcast), compliance rules and the
// 15% winnings withholding tax, all on GREENROOM's own tables and ledger refs.
'use strict';

const crypto = require('node:crypto');
const chain = require('./chaincheck');
const hd = require('./hdwallet');
const evm = require('./evmsign');

// Supported assets: each is enabled only when its own deposit address is
// configured and validates for that network. Addresses are read from the
// operator's AGROTRADE environment first (AGRO_DEPOSIT_ADDRESS_*), with
// GREENROOM-specific GR_DEPOSIT_ADDRESS_* taking precedence when both are set.
// USDT-BEP20 is the primary pair.
const ADDRESS_ENV = {
  'USDT-BEP20': ['GR_DEPOSIT_ADDRESS_BEP20', 'AGRO_DEPOSIT_ADDRESS_BEP20'],
  'USDT-XLAYER': ['GR_DEPOSIT_ADDRESS_XLAYER', 'AGRO_DEPOSIT_ADDRESS_XLAYER'],
  'USDT-SOL': ['GR_DEPOSIT_ADDRESS_SOL', 'AGRO_DEPOSIT_ADDRESS_SOL'],
  'USDT-ERC20': ['GR_DEPOSIT_ADDRESS_ERC20', 'AGRO_DEPOSIT_ADDRESS_ERC20'],
};
const envFirst = names => {
  for (const n of names) { const v = String(process.env[n] || '').trim(); if (v) return v; }
  return '';
};

// Personal deposit addresses: when the operator's watch-only xpub is set
// (GR_EVM_XPUB, falling back to the shared AGRO_EVM_XPUB), every EVM asset
// gets a unique per-player address derived at m/0/{playerId}. Deposits are
// credited by recipient address, so no amount-offset matching is needed and
// players effectively own their deposit address. The app NEVER holds a
// private key — the xpub alone derives the addresses.
const XPUB = envFirst(['GR_EVM_XPUB', 'AGRO_EVM_XPUB']);
const PERSONAL = XPUB && hd.isValidXpub(XPUB) ? XPUB : '';
if (XPUB && !PERSONAL) console.warn('[greenroom] GR_EVM_XPUB is not a valid BIP32 xpub — per-user deposit addresses disabled, falling back to the shared address');
if (PERSONAL) console.warn('[greenroom] per-user deposit addresses derive NON-HARDENED paths (m/0/{id}): a leaked child private key plus this xpub reveals the parent key. Keep GR_EVM_XPUB on an isolated watch-only signer and never import it into a hot wallet.');
const isEvmAsset = a => a !== 'USDT-SOL';
const userAddr = u => { try { return PERSONAL ? hd.deriveAddress(PERSONAL, u) : ''; } catch { return ''; } };
// Treasury wallet: receives the swept 15% winnings withholding and house fees
// (the counter below tracks what the payout operator owes it).
const TREASURY = String(process.env.GR_TREASURY_ADDRESS || '').trim();
// Automatic withdrawals: when the operator's EVM hot key is set, EVM payouts
// that pass the compliance gate are signed and broadcast immediately (ERC-20
// transfer from the hot wallet) — no manual admin approval step. Solana
// payouts and networks the key cannot cover stay in the review queue.
const HOT_KEY = String(process.env.GR_HOT_EVM_KEY || process.env.AGRO_HOT_EVM_KEY || '').trim();
const HOT_ADDR = (() => { try { return HOT_KEY ? evm.addressFromPriv(HOT_KEY) : ''; } catch (e) { console.warn('[greenroom] GR_HOT_EVM_KEY is not a valid private key — automatic withdrawals disabled:', e.message); return ''; } })();
const MIN_WITHDRAWAL_UGX = Math.max(1000, Number(process.env.GR_MIN_WITHDRAWAL_UGX) || 5000);
const RATE_URL = process.env.RATE_API_URL || 'https://open.er-api.com/v6/latest/USD';
let rate = Number(process.env.UGX_PER_USD) || 0;
async function refreshRate() {
  try {
    const r = await fetch(RATE_URL, { signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    const ugx = d && d.rates && d.rates.UGX;
    // Sanity band (2,000–6,000 UGX/USD) applies on the first fetch too: a
    // broken or manipulated feed must never seed the rate at boot.
    if (typeof ugx === 'number' && ugx >= 2000 && ugx <= 6000) {
      if (rate && Math.abs(ugx - rate) / rate > 0.1) return; // >10% move per fetch is treated as a bad feed
      rate = ugx;
    }
  } catch {}
}
refreshRate();
setInterval(refreshRate, 3600000).unref();

const MIN_DEPOSIT_USD = Number(process.env.GR_MIN_DEPOSIT_USD) || 10;
const VERIFY_THRESHOLD = Number(process.env.GR_VERIFY_THRESHOLD_UGX) || 100_000;
const TAX_PCT = Math.min(50, Math.max(0, Number(process.env.GR_WITHHOLD_TAX_PCT ?? 15)));
const MAX_OPEN_INTENTS = 5;
// Dust partition: the micro-USDT offset baked into every deposit amount comes
// from this range. When the deposit wallet is shared with AgroTrade, give the
// two apps disjoint ranges (e.g. GR_DUST_MIN=1 GR_DUST_MAX=4999 there and
// 5000..9999 on AgroTrade) so auto-detect can never credit the other app's
// payment. Dedicated GR_DEPOSIT_ADDRESS_* wallets make this unnecessary.
const DUST_MIN = Math.min(Math.max(Number(process.env.GR_DUST_MIN) || 1, 1), 999999);
const DUST_MAX = Math.min(Math.max(Number(process.env.GR_DUST_MAX) || 999999, DUST_MIN), 999999); // 6-digit micro offset: ~1 in a million per amount
const MAX_WITHDRAWALS_24H = 5;
// Aggregate payout limits: any single exploit or stolen session must not be
// able to drain the hot wallet. These are checked on every withdrawal request.
const DAILY_PAYOUT_UGX = Math.max(50_000, Number(process.env.GR_DAILY_PAYOUT_UGX) || 2_000_000);
const GLOBAL_DAILY_PAYOUT_UGX = Math.max(DAILY_PAYOUT_UGX, Number(process.env.GR_GLOBAL_DAILY_PAYOUT_UGX) || 10_000_000);
// Above this size a payout ALWAYS needs manual approval, even with no risk flags.
const MAX_AUTO_PAYOUT_UGX = Math.max(50_000, Number(process.env.GR_MAX_AUTO_PAYOUT_UGX) || 500_000);
// Deposits must be wagered this many times before any withdrawal (anti-mixer).
const WAGER_MULT = Math.max(1, Number(process.env.GR_WAGER_MULT) || 1);
// Auto-detect: watch the shared wallet for incoming USDT and credit matching
// deposits without a TxID — the same flow AgroTrade runs. AGRO_AUTO_DETECT=0 disables.
const AUTO_DETECT = process.env.AGRO_AUTO_DETECT !== '0';
const USDT_TOL = 5e-7; // half a micro-USDT — intents carry a unique random micro offset
const normTx = (asset, tx) => (asset === 'USDT-SOL' ? String(tx).trim() : String(tx).trim().toLowerCase());

module.exports = ({ db, post, need, money, balance, canPlay, live, limits }, verify = chain.verifyCryptoDeposit) => {
  const assets = Object.keys(ADDRESS_ENV)
    .map(a => ({ key: a, address: envFirst(ADDRESS_ENV[a]) }))
    .filter(a => (a.address && chain.isValidAddress(a.key, a.address)) || (!a.address && PERSONAL && isEvmAsset(a.key) && chain.ASSETS[a.key]));
  const has = a => assets.some(x => x.key === a);
  const addrOf = a => (assets.find(x => x.key === a) || {}).address;
  const blocklist = new Set(String(process.env.GR_BLOCKLIST || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean));

  db.exec(`
CREATE TABLE IF NOT EXISTS gr_deposits(id INTEGER PRIMARY KEY, user INT, asset TEXT, usd REAL, ugx INT,
  tx TEXT UNIQUE, status TEXT DEFAULT 'waiting', at INT, addr TEXT);
CREATE TABLE IF NOT EXISTS gr_withdrawals(id INTEGER PRIMARY KEY, user INT, ugx INT, asset TEXT, dest TEXT,
  tax INT DEFAULT 0, taxable INT DEFAULT 0, status TEXT DEFAULT 'review', note TEXT, tx TEXT, at INT);
CREATE TABLE IF NOT EXISTS gr_scan(asset TEXT PRIMARY KEY, block INT);
CREATE TABLE IF NOT EXISTS gr_treasury(id INTEGER PRIMARY KEY CHECK(id=1), ugx INT DEFAULT 0, n INT DEFAULT 0);
CREATE TABLE IF NOT EXISTS deposit_flags(asset TEXT PRIMARY KEY, enabled INT DEFAULT 1, note TEXT DEFAULT '', updated_at INT DEFAULT 0)`);
  try { db.exec('ALTER TABLE gr_deposits ADD COLUMN addr TEXT'); } catch {} // pre-personal installs
  try { db.exec("ALTER TABLE gr_withdrawals ADD COLUMN flags TEXT DEFAULT ''"); } catch {}

  const q = s => db.prepare(s);
  const all = (s, ...a) => db.prepare(s).all(...a);
  const fail = (m, code = 400) => need(false, m, code);

  for (const a of Object.keys(ADDRESS_ENV)) // every network starts OPEN
    q('INSERT OR IGNORE INTO deposit_flags(asset,enabled,note,updated_at) VALUES(?,1,?,?)').run(a, '', Date.now());

  // Stuck-broadcast sweeper: a crash between signing and the RPC response
  // would otherwise leave rows in 'broadcasting' forever. Re-queue them as
  // UNKNOWN — never straight back to 'review', because the transfer may
  // already be on-chain and re-broadcasting it would pay the player twice.
  q("UPDATE gr_withdrawals SET status='broadcast_unknown', note='server restarted mid-broadcast — verify on-chain before paying; do NOT resend blindly' WHERE status='broadcasting'");
  const isOpen = a => {
    const r = q('SELECT enabled FROM deposit_flags WHERE asset=?').get(String(a || ''));
    return !r || r.enabled !== 0;
  };
  const needOpen = a => {
    if (isOpen(a)) return;
    const r = q('SELECT note FROM deposit_flags WHERE asset=?').get(String(a || ''));
    fail(`${a} deposits are temporarily closed${r && r.note ? ': ' + r.note : ''}`, 403);
  };

  // Net winnings for the withholding tax. Withdrawal escrow movements
  // (gr_whold holds and gr_wrefund releases) are excluded on BOTH sides, so
  // a rejected withdrawal can never inflate the taxable base.
  const netWinnings = u => Number(q(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user=? AND
    (type='win' OR type LIKE '%\\_win' ESCAPE '\\' OR type IN ('stake','casino_stake','dice_stake','refund','league_entry','league_prize'))`).get(u).s);
  const taxedBase = u => Number(q("SELECT COALESCE(SUM(taxable),0) s FROM gr_withdrawals WHERE user=? AND status!='rejected'").get(u).s);
  const taxFor = (u, amount) => {
    if (!TAX_PCT) return { tax: 0, taxable: 0 };
    const untaxed = Math.max(0, netWinnings(u) - taxedBase(u));
    const taxable = Math.max(0, Math.min(amount, untaxed));
    return { tax: Math.round(taxable * TAX_PCT / 100), taxable };
  };

  /* ---------------- deposit engine ---------------- */
  function createDeposit(user, asset, ugx) {
    need(live, 'Crypto deposits are off in demo mode', 403);
    canPlay(user);
    need(has(asset), 'Network not available');
    needOpen(asset);
    // EVM assets prefer the player's own derived address; Solana and shared
    // wallets (xpub unset) fall back to the operator's pinned address.
    const personal = PERSONAL && isEvmAsset(asset) ? userAddr(user) : '';
    const address = personal || addrOf(asset);
    need(address, 'Network not available');
    need(Number.isSafeInteger(ugx) && ugx >= 1000, 'Amount must be UGX 1,000 or more');
    need(rate > 0, 'Exchange rate not ready, try again shortly', 503);
    if (limits) { // one shared daily deposit allowance across every cashier path
      const today = Number(q("SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user=? AND type='deposit' AND at>=datetime('now','-1 day')").get(user).s);
      need(today + ugx <= limits(user).daily, 'Daily deposit limit reached');
    }
    const open = q("SELECT COUNT(*) n FROM gr_deposits WHERE user=? AND status='waiting' AND tx IS NULL AND at>?")
      .get(user, Date.now() - 3600000).n;
    need(open < MAX_OPEN_INTENTS, 'You have too many open deposits. Complete or wait for them to expire.');
    const usd = Math.round((Math.ceil((ugx / rate) * 100) / 100 + crypto.randomInt(DUST_MIN, DUST_MAX + 1) / 1e6) * 1e6) / 1e6;
    need(usd >= MIN_DEPOSIT_USD, `Minimum deposit is ${MIN_DEPOSIT_USD} USDT`);
    const id = Number(q('INSERT INTO gr_deposits(user,asset,usd,ugx,at,addr) VALUES(?,?,?,?,?,?)')
      .run(user, asset, usd, ugx, Date.now(), personal || null).lastInsertRowid);
    return { id, asset, address, send: usd.toFixed(6), ugx, minDepositUsd: MIN_DEPOSIT_USD, personal: !!personal };
  }

  let chainQ = Promise.resolve();
  const queued = fn => { chainQ = chainQ.then(fn, fn); return chainQ; };

  async function checkDeposit(id) {
    const d = q("SELECT * FROM gr_deposits WHERE id=? AND status='waiting' AND tx IS NOT NULL").get(id);
    if (!d) return { status: 'closed' };
    const r = await verify({ asset: d.asset, txHash: d.tx, address: d.addr || addrOf(d.asset) });
    if (r.manual) return { status: 'checking', note: r.error };
    if (!r.ok || !r.confirmed) return { status: 'checking', note: r.error };
    // Compare in integer micro-USDT when the chain verifier provides it, so an
    // 18-decimal amount never drifts through a float before the match.
    const wantMicro = BigInt(Math.max(0, Math.round(d.usd * 1e6)));
    // Personal address: the payment is unmistakably the player's, so an
    // overpayment still credits the declared amount (the surplus stays on
    // their own address). A shared address keeps the exact-match rule —
    // a wrong amount there is ambiguous and must not be guessed.
    const mismatch = d.addr
      ? (r.amountMicro !== undefined ? r.amountMicro < wantMicro : r.amountUsd + USDT_TOL < d.usd)
      : (r.amountMicro !== undefined ? r.amountMicro !== wantMicro : Math.abs(r.amountUsd - d.usd) > USDT_TOL);
    if (mismatch) {
      q("UPDATE gr_deposits SET status='review' WHERE id=? AND status='waiting'").run(id);
      return { status: 'review', note: d.addr ? 'Underpaid — the verified amount is below the declared amount' : 'Underpaid, overpaid or wrong asset — compliance review' };
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (q("UPDATE gr_deposits SET status='credited' WHERE id=? AND status='waiting'").run(id).changes)
        post(d.user, d.ugx, 'deposit', `grdep:tx:${d.asset}:${d.tx}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { status: 'credited' };
  }

  async function claimDeposit(user, id, hash) {
    need(live, 'Crypto deposits are off in demo mode', 403);
    const d = q("SELECT * FROM gr_deposits WHERE id=? AND user=? AND status='waiting' AND at>?").get(id, user, Date.now() - 86400000);
    if (!d) fail('Deposit not found or expired');
    let tx = String(hash).trim();
    need(chain.isValidTxHash(d.asset, tx), 'That is not a valid TxID');
    if (d.asset !== 'USDT-SOL') tx = tx.toLowerCase();
    // Verify FIRST, then lock: a typo or on-chain-failed TxID must never
    // permanently occupy the slot on a pending intent.
    const r = await verify({ asset: d.asset, txHash: tx, address: d.addr || addrOf(d.asset) });
    if (r.manual) {
      // Chain unreachable — record it so the 60s checker retries it. While the
      // intent is still waiting, the player may replace it with the real TxID.
      let set;
      try { set = q("UPDATE gr_deposits SET tx=? WHERE id=? AND status='waiting'").run(tx, id).changes; }
      catch { fail('TxID already used'); }
      if (!set) fail('Deposit is no longer open');
      return { status: 'checking', note: r.error };
    }
    if (!r.ok) {
      // Verified as failed (wrong chain/asset or reverted) — free the slot if
      // this same TxID was locked earlier so the real one can be submitted.
      q("UPDATE gr_deposits SET tx=NULL WHERE id=? AND status='waiting' AND tx=?").run(id, tx);
      fail(r.error || 'Could not verify yet, try again');
    }
    // Verified good — lock the TxID on this intent (replacing any earlier
    // manual entry). The UNIQUE constraint still blocks another intent from
    // claiming the same transfer afterwards.
    let okSet;
    try { okSet = q("UPDATE gr_deposits SET tx=? WHERE id=? AND status='waiting'").run(tx, id).changes; }
    catch { fail('TxID already used'); }
    if (!okSet) fail('Deposit is no longer open');
    return queued(() => checkDeposit(id));
  }

  setInterval(() => queued(async () => {
    if (!(rate > 0 && assets.length)) return;
    // Expire abandoned intents (they hold no funds) so they stop counting anywhere.
    q("UPDATE gr_deposits SET status='expired' WHERE status='waiting' AND at<?").run(Date.now() - 86400000);
    for (const r of q("SELECT id FROM gr_deposits WHERE status='waiting' AND tx IS NOT NULL ORDER BY random() LIMIT 20").all())
      await checkDeposit(r.id).catch(() => {});
    await autoDetect();
  }), 60000).unref();

  /* ---- auto-detect: watch the deposit wallet for incoming transfers ---- */
  const padTopic = a => '0x' + String(a).toLowerCase().replace(/^0x/, '').padStart(64, '0');
  if (AUTO_DETECT) { // a shared AGRO_* address risks cross-app double-crediting
    for (const a of assets) {
      const envKeys = ADDRESS_ENV[a.key] || [];
      const agroOnly = a.address && envKeys.slice(1).some(n => String(process.env[n] || '').trim() === a.address) && !envKeys.slice(0, 1).some(n => String(process.env[n] || '').trim());
      if (agroOnly) console.warn(`[greenroom] ${a.key} deposits use AGRO_DEPOSIT_ADDRESS_* (shared with AgroTrade) — set ${envKeys[0]} to a dedicated GREENROOM address to avoid cross-app credit collisions`);
    }
  }
  async function chainIncoming(asset, address) {
    const cfg = chain.ASSETS[asset];
    if (asset === 'USDT-SOL') {
      // Signature-based scan with no cursor: gr_deposits.tx uniqueness already
      // dedupes anything seen on a previous pass.
      const sigs = await chain.rpcPost(cfg.rpc, 'getSignaturesForAddress', [address, { limit: 12 }]);
      return (Array.isArray(sigs) ? sigs : []).filter(s => s && !s.err).map(s => s.signature);
    }
    const head = Number(BigInt(await chain.rpcPost(cfg.rpc, 'eth_blockNumber', [])));
    // Resume from the last scanned block so restarts, RPC blips and slow
    // confirmations never silently skip a transfer (capped at ~36h of BSC).
    const scanKey = `${asset}:${String(address).toLowerCase()}`;
    const cur = q('SELECT block FROM gr_scan WHERE asset=?').get(scanKey);
    // Cap log span to 4,000 blocks so free public RPCs do not reject the query.
    const from = Math.max(cur ? cur.block + 1 : head - 120, head - 4000, 0);
    if (from > head) return [];
    const logs = await chain.rpcPost(cfg.rpc, 'eth_getLogs', [{
      fromBlock: '0x' + from.toString(16), toBlock: 'latest', address: cfg.contracts,
      topics: [chain.TRANSFER_TOPIC, null, padTopic(address)],
    }]);
    // Per-address cursor advances only behind confirmation depth so failures on
    // one address never skip unconfirmed transfers on another.
    const safeHead = Math.max(0, head - (cfg.confirmations || 12));
    if (!cur || safeHead > cur.block) {
      q('INSERT INTO gr_scan(asset,block) VALUES(?,?) ON CONFLICT(asset) DO UPDATE SET block=excluded.block')
        .run(scanKey, safeHead);
    }
    return (Array.isArray(logs) ? logs : []).map(l => l.transactionHash).filter(Boolean);
  }
  async function autoDetect() {
    if (!AUTO_DETECT) return;
    const open = all("SELECT id, user, asset, usd, addr FROM gr_deposits WHERE status='waiting' AND tx IS NULL AND at>? ORDER BY id", Date.now() - 86400000);
    if (!open.length) return;
    const byAsset = {};
    for (const o of open) (byAsset[o.asset] = byAsset[o.asset] || []).push(o);
    for (const [asset, list] of Object.entries(byAsset)) {
      // Scan the shared address once and each player's personal address (the
      // cursor is per asset, so every address sees the same block window).
      const personal = [...new Set(list.filter(o => o.addr).map(o => o.addr))].slice(0, 25);
      const shared = addrOf(asset) || '';
      const addresses = [...(shared ? [shared] : []), ...personal];
      for (const address of addresses) {
        let hashes;
        try { hashes = await chainIncoming(asset, address); }
        catch (e) { console.warn('[greenroom] autoDetect', asset, e.message); continue; } // TxID claim still works
        const isShared = address === shared && !list.some(o => o.addr === address);
        const mine = isShared ? list.filter(o => !o.addr) : list.filter(o => o.addr === address);
        if (!mine.length) continue;
        for (const h of hashes) {
          const tx = normTx(asset, h);
          if (q('SELECT 1 FROM gr_deposits WHERE tx=?').get(tx)) continue; // already recorded
          const r = await verify({ asset, txHash: tx, address })
            .catch(e => { console.warn('[greenroom] autoDetect verify', asset, e.message); return null; });
          if (!r || r.manual || !r.ok || !r.confirmed) continue;
          // Shared address: credit ONLY an exact integer micro-USDT match to a
          // pending intent — random incoming payments are never credited.
          // Personal address: exact match first, else a lone intent this
          // payment covers (the recipient address already proves ownership).
          const wantMicro = o => BigInt(Math.max(0, Math.round(o.usd * 1e6)));
          let m;
          if (isShared) {
            m = r.amountMicro !== undefined
              ? mine.find(o => r.amountMicro === wantMicro(o))
              : (typeof r.amountUsd === 'number' ? mine.find(o => Math.abs(o.usd - r.amountUsd) <= USDT_TOL) : null);
          } else {
            m = r.amountMicro !== undefined ? mine.find(o => r.amountMicro === wantMicro(o)) : undefined;
            if (!m && mine.length === 1 && (r.amountMicro !== undefined
              ? r.amountMicro >= wantMicro(mine[0])
              : typeof r.amountUsd === 'number' && r.amountUsd + USDT_TOL >= mine[0].usd)) m = mine[0];
          }
          if (!m) continue;
          try { q('UPDATE gr_deposits SET tx=? WHERE id=? AND tx IS NULL').run(tx, m.id); } catch { continue; }
          await checkDeposit(m.id).catch(() => {});
        }
      }
    }
  }

  /* ---------------- withdrawal engine ---------------- */
  function requestWithdrawal(user, uverified, b) {
    need(live, 'Withdrawals are off in demo mode', 403);
    // Deliberately NO canPlay() here: a self-excluded player must still be able
    // to withdraw their own money — exclusion blocks play, never exit.
    const amount = money(b.amount);
    need(amount >= MIN_WITHDRAWAL_UGX, `Minimum withdrawal is ${MIN_WITHDRAWAL_UGX.toLocaleString()} UGX`);
    needOpen(b.asset);
    // Withdrawals unlock only after real activity: the account must have
    // funded itself at least once and played at least one wagered round.
    need(q("SELECT 1 FROM ledger WHERE user=? AND type='deposit' AND amount>0 LIMIT 1").get(user), 'Make your first deposit before withdrawing');
    // Anti-mixer playthrough: deposits must be wagered (not just passed
    // through one round) before they can leave the platform again.
    const staked = q("SELECT COALESCE(SUM(-amount),0) s FROM ledger WHERE user=? AND amount<0 AND type IN ('stake','casino_stake','dice_stake','league_entry')").get(user).s;
    const deposited = q("SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user=? AND type='deposit'").get(user).s;
    need(staked >= deposited * WAGER_MULT, `Wager at least ${(deposited * WAGER_MULT).toLocaleString()} UGX before withdrawing`);
    need(typeof b.dest === 'string' && b.dest.length >= 10, 'Destination wallet required');
    const dest = b.dest.trim();
    need(has(b.asset), 'Network not available');
    need(chain.isValidAddress(b.asset, dest), 'That is not a valid destination address for this network');
    need(!blocklist.has(dest.toLowerCase()), 'Destination not permitted');
    need(balance(user) >= amount, 'Insufficient balance');
    const day = q('SELECT COUNT(*) n FROM gr_withdrawals WHERE user=? AND at>?').get(user, Date.now() - 86400000).n;
    need(day < MAX_WITHDRAWALS_24H, 'Daily withdrawal request limit reached');
    // Aggregate caps (pending holds included, so parallel requests cannot exceed them).
    const ACTIVE = "status IN ('paid','review','broadcasting','broadcast_unknown')";
    const user24 = q(`SELECT COALESCE(SUM(ugx),0) s FROM gr_withdrawals WHERE user=? AND at>? AND ${ACTIVE}`).get(user, Date.now() - 86400000).s;
    need(user24 + amount <= DAILY_PAYOUT_UGX, `Daily payout limit is ${DAILY_PAYOUT_UGX.toLocaleString()} UGX`);
    const glob24 = q(`SELECT COALESCE(SUM(ugx),0) s FROM gr_withdrawals WHERE at>? AND ${ACTIVE}`).get(Date.now() - 86400000).s;
    need(glob24 + amount <= GLOBAL_DAILY_PAYOUT_UGX, 'Platform daily payout limit reached — try again later');
    // Compliance: the UGX 100,000 trigger is an ENHANCED check, never the only one.
    const flags = [];
    if (amount >= VERIFY_THRESHOLD && !uverified) {
      return { status: 'verification_required', note: `Withdrawals of ${VERIFY_THRESHOLD.toLocaleString()} UGX or more need identity verification first` };
    }
    if (!uverified) flags.push('unverified-account');
    const lastDest = q("SELECT dest FROM gr_withdrawals WHERE user=? AND status!='rejected' ORDER BY id DESC LIMIT 1").get(user);
    if (dest.toLowerCase() !== String((lastDest || {}).dest || '').toLowerCase()) flags.push('new-destination');
    if (amount >= VERIFY_THRESHOLD) flags.push('enhanced-verification');
    const { tax, taxable } = taxFor(user, amount);
    const flagStr = flags.join(',');
    const id = Number(q('INSERT INTO gr_withdrawals(user,ugx,asset,dest,tax,taxable,status,note,at,flags) VALUES(?,?,?,?,?,?,?,?,?,?)')
      .run(user, amount, b.asset, dest, tax, taxable, 'review', flagStr, Date.now(), flagStr).lastInsertRowid);
    post(user, -amount, 'gr_whold', `grwd:${id}`); // reserve the funds
    return { id, status: 'review', tax, payout: amount - tax, note: HOT_KEY && b.asset !== 'USDT-SOL' ? 'Broadcasting…' : 'Queued for compliance approval and broadcast' };
  }

  // Automatic settlement: sign and broadcast the ERC-20 payout from the hot
  // wallet immediately after the compliance gate passed. Called by the
  // /gr/withdraw route after the request transaction commits.
  let payoutQ = Promise.resolve();
  const serialPayout = fn => { payoutQ = payoutQ.then(fn, fn); return payoutQ; };

  function settleWithdrawal(id) {
    return serialPayout(async () => {
      const w = q("SELECT * FROM gr_withdrawals WHERE id=? AND status='review'").get(id);
      if (!w) return { status: 'closed' };
      // Risk flags (unverified-account, new-destination, enhanced-verification)
      // and oversized payouts are exactly the ones that must never auto-pay.
      if (w.flags) return { status: 'review', note: `Risk flags: ${w.flags} — manual approval required` };
      if (w.ugx > MAX_AUTO_PAYOUT_UGX) return { status: 'review', note: `Above the ${MAX_AUTO_PAYOUT_UGX.toLocaleString()} UGX auto-payout cap — manual approval required` };
      const cfg = chain.ASSETS[w.asset];
      if (!HOT_KEY || !HOT_ADDR || !cfg || !cfg.chainId || !cfg.rpc || !cfg.contracts || !cfg.contracts.length) {
        return { status: 'review', note: 'Queued for compliance approval and broadcast' };
      }
      // Atomically claim the row so concurrent callers never double-broadcast.
      if (!q("UPDATE gr_withdrawals SET status='broadcasting' WHERE id=? AND status='review'").run(id).changes) {
        return { status: 'review', note: 'Broadcast already in progress' };
      }
      try {
        const txHash = await broadcast({ asset: w.asset, rpc: cfg.rpc, chainId: cfg.chainId, token: cfg.contracts[0], decimals: cfg.decimals, maxGas: cfg.maxGas, dest: w.dest, ugx: w.ugx, tax: w.tax });
        db.exec('BEGIN IMMEDIATE');
        try {
          if (q("UPDATE gr_withdrawals SET status='paid', tx=?, note='auto' WHERE id=? AND status='broadcasting'").run(String(txHash).toLowerCase(), id).changes) {
            if (w.tax > 0) {
              post(w.user, 0, 'gr_tax', `grtax:${w.id}:${w.tax}`);
              q('INSERT INTO gr_treasury(id,ugx,n) VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET ugx=ugx+excluded.ugx, n=n+1').run(w.tax);
            }
          }
          db.exec('COMMIT');
        } catch (e) { db.exec('ROLLBACK'); throw e; }
        return { status: 'paid', tx: String(txHash) };
      } catch (e) {
        const msg = String(e.message || e).slice(0, 140);
        // A timeout / dropped connection after eth_sendRawTransaction means the
        // transfer MAY be on-chain. Reverting that to 'review' invites a
        // double payout, so unknown outcomes go to 'broadcast_unknown' for
        // on-chain verification. Only deterministic rejections return to review.
        const unknown = /timeout|abort|network|econn|socket|fetch failed|terminated|unreachable|5\d\d/i.test(msg);
        const status = unknown ? 'broadcast_unknown' : 'review';
        q("UPDATE gr_withdrawals SET status=?, note=? WHERE id=? AND status='broadcasting'").run(
          status,
          (unknown ? 'broadcast result unknown — verify the nonce/tx on-chain before paying; do NOT resend blindly: ' : 'auto-broadcast failed: ') + msg,
          id);
        console.warn('[greenroom] auto-broadcast', w.asset, status, msg);
        return { status, note: unknown ? 'Broadcast result unknown — queued for on-chain verification' : 'Auto-broadcast failed — queued for operator review' };
      }
    });
  }

  async function broadcast({ rpc, chainId, token, decimals, maxGas, dest, ugx, tax }) {
    const rateNow = rate; // captured once so UGX→USD→token units stay consistent
    if (!(rateNow > 0)) throw new Error('Exchange rate not ready');
    const payoutUsd = (ugx - tax) / rateNow;
    const micro = BigInt(Math.max(0, Math.round(payoutUsd * 1e6)));
    const scale = BigInt(decimals) - 6n;
    const rawAmount = scale >= 0n ? micro * 10n ** scale : micro / 10n ** (-scale);
    const nonce = BigInt(await chain.rpcPost(rpc, 'eth_getTransactionCount', [HOT_ADDR, 'pending']));
    const gasPriceWei = BigInt(await chain.rpcPost(rpc, 'eth_gasPrice', []));
    // A single RPC answering with an absurd gas price (spike or compromise)
    // must not drain the hot wallet's native balance. Abort to manual review.
    const maxGwei = Math.max(1, Number(process.env.GR_MAX_GAS_GWEI) || 100);
    if (gasPriceWei > BigInt(maxGwei) * 1_000_000_000n) {
      throw new Error(`RPC gas price ${(Number(gasPriceWei) / 1e9).toFixed(1)} gwei exceeds the ${maxGwei} gwei safety cap — manual review`);
    }
    const gasPrice = gasPriceWei;
    const data = evm.erc20TransferData(dest, rawAmount);
    const gasLimit = BigInt(Math.max(90000, Number(maxGas) || 120000));
    const raw = evm.signRawTx({ nonce, gasPrice, gas: gasLimit, to: token, value: 0n, data, chainId }, HOT_KEY);
    const hash = await chain.rpcPost(rpc, 'eth_sendRawTransaction', ['0x' + raw.toString('hex')]);
    if (typeof hash !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error('Broadcast rejected by the network');
    return hash;
  }

  /* ---------------- admin (payment operations) ---------------- */
  const adminQueue = () => ({
    deposits: all("SELECT id,user,asset,usd,ugx,status,tx,addr,at FROM gr_deposits WHERE status IN ('waiting','review') ORDER BY id DESC LIMIT 50"),
    withdrawals: all("SELECT id,user,ugx,asset,dest,tax,taxable,status,note,at FROM gr_withdrawals WHERE status IN ('review','broadcast_unknown') ORDER BY id DESC LIMIT 50"),
    networks: all('SELECT asset, enabled, note, updated_at FROM deposit_flags ORDER BY asset'),
    treasury: {
      address: TREASURY || '',
      sweepOwedUgx: Number(q('SELECT COALESCE(ugx,0) s FROM gr_treasury WHERE id=1').get()?.s || 0),
      taxEvents: Number(q('SELECT COALESCE(n,0) s FROM gr_treasury WHERE id=1').get()?.s || 0),
    },
  });

  function resolveDeposit(id, approve) {
    const d = q("SELECT * FROM gr_deposits WHERE id=? AND status='review'").get(id);
    need(d, 'Deposit not in review');
    // Runs inside the admin route's BEGIN IMMEDIATE — never open a nested one.
    if (approve) {
      // Same ledger reference format as auto-credited deposits, so a reviewed
      // deposit can never be credited a second time through another path.
      const ref = d.tx ? `grdep:tx:${d.asset}:${d.tx}` : `grdep:manual:${d.id}`;
      if (q("UPDATE gr_deposits SET status='credited' WHERE id=? AND status='review'").run(id).changes)
        post(d.user, d.ugx, 'deposit', ref);
      return { status: 'credited' };
    }
    q("UPDATE gr_deposits SET status='rejected' WHERE id=?").run(id);
    return { status: 'rejected' };
  }

  // On-chain proof for the admin "mark paid" action: a well-formed hash alone
  // proves nothing. For EVM assets the receipt must exist, be successful, and
  // be addressed to that asset's USDT token contract. Anything unverifiable
  // needs an explicit force override (recorded in the row's note).
  async function verifyPayoutTx(asset, txHash) {
    const cfg = chain.ASSETS[asset];
    if (isEvmAsset(asset) && cfg && cfg.rpc && cfg.contracts && cfg.contracts.length) {
      const r = await chain.rpcPost(cfg.rpc, 'eth_getTransactionReceipt', [txHash]);
      need(r && typeof r === 'object', 'No receipt found for that tx hash on ' + asset);
      need(String(r.status).toLowerCase() === '0x1', 'That transaction failed on-chain');
      need(String(r.to || '').toLowerCase() === String(cfg.contracts[0]).toLowerCase(), 'That tx is not a transfer of this asset\'s token contract');
      return true;
    }
    return false; // no on-chain check possible (e.g. USDT-SOL) — caller decides
  }

  async function resolveWithdrawal(id, approve, tx, force) {
    // broadcast_unknown rows resolve here too: the operator verifies on-chain
    // and either records the real tx (paid) or rejects and refunds the hold.
    const w = q("SELECT * FROM gr_withdrawals WHERE id=? AND status IN ('review','broadcast_unknown')").get(id);
    need(w, 'Withdrawal not pending');
    if (approve) {
      need(typeof tx === 'string' && chain.isValidTxHash(w.asset, tx.trim()), 'Broadcast transaction hash required to mark as paid');
      const t = w.asset === 'USDT-SOL' ? tx.trim() : tx.trim().toLowerCase(); // Base58 is case-sensitive
      let verified = false;
      let verifyErr = '';
      try { verified = await verifyPayoutTx(w.asset, t); }
      catch (e) { verifyErr = String(e.message || e); }
      need(verified || force === true, `Payout tx could not be verified on-chain${verifyErr ? ' — ' + verifyErr : ''}. Pass force:true to record it anyway`);
      try { q("UPDATE gr_withdrawals SET status='paid', tx=?, note=? WHERE id=?").run(t, verified ? '' : 'marked paid WITHOUT on-chain verification (operator override)', id); } catch { fail('That tx hash is already recorded'); }
      if (w.tax > 0) {
        post(w.user, 0, 'gr_tax', `grtax:${w.id}:${w.tax}`); // 15% winnings withholding record
        q('INSERT INTO gr_treasury(id,ugx,n) VALUES(1,?,1) ON CONFLICT(id) DO UPDATE SET ugx=ugx+excluded.ugx, n=n+1').run(w.tax);
      }
      return { status: 'paid' };
    }
    q("UPDATE gr_withdrawals SET status='rejected' WHERE id=?").run(id);
    post(w.user, w.ugx, 'gr_wrefund', `grwd-refund:${w.id}`); // release the hold
    return { status: 'rejected' };
  }


  const mine = u => ({
    deposits: all('SELECT id,asset,ugx,usd,status,at FROM gr_deposits WHERE user=? ORDER BY id DESC LIMIT 20', u),
    withdrawals: all('SELECT id,asset,ugx,dest,tax,status,tx,at FROM gr_withdrawals WHERE user=? ORDER BY id DESC LIMIT 20', u),
  });

  function setNetwork(asset, enabled, note) {
    need(ADDRESS_ENV[String(asset || '')], 'Unknown network');
    q(`INSERT INTO deposit_flags(asset,enabled,note,updated_at) VALUES(?,?,?,?)
       ON CONFLICT(asset) DO UPDATE SET enabled=excluded.enabled, note=excluded.note, updated_at=excluded.updated_at`)
      .run(String(asset), enabled ? 1 : 0, String(note || '').trim().slice(0, 140), Date.now());
    return { ok: true, asset, enabled: !!enabled };
  }

  return {
    get enabled() { return rate > 0 && assets.length > 0; },
    get rate() { return Math.round(rate * 10) / 10; },
    assets: assets.map(a => a.key),
    get config() { return { minDepositUsd: MIN_DEPOSIT_USD, minWithdrawalUgx: MIN_WITHDRAWAL_UGX, verifyThreshold: VERIFY_THRESHOLD, taxPct: TAX_PCT, autoDetect: AUTO_DETECT, autoWithdrawals: !!HOT_KEY && !!HOT_ADDR, personalAddresses: !!PERSONAL, treasuryAddress: TREASURY || '',
      flags: Object.fromEntries(all('SELECT asset, enabled, note FROM deposit_flags').map(r => [r.asset, { enabled: !!r.enabled, note: r.note || '' }])) }; },
    createDeposit, claimDeposit, requestWithdrawal, settleWithdrawal, adminQueue, resolveDeposit, resolveWithdrawal, mine, autoDetect, userAddr, setNetwork,
  };
};
