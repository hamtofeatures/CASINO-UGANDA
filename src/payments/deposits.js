// AgroTrade's deposit method: the player pays the operator's address, pastes the TxID,
// and the blockchain is checked (chaincheck.js, taken from AgroTrade).
const crypto = require('node:crypto');
const chain = require('./chaincheck');
let rate = Number(process.env.UGX_PER_USD) || 0;
const RATE_URL = process.env.RATE_API_URL || 'https://open.er-api.com/v6/latest/USD';
async function refreshRate() {
  try {
    const r = await fetch(RATE_URL, { signal: AbortSignal.timeout(8000) });
    const d = await r.json();
    const ugx = d && d.rates && d.rates.UGX;
    if (typeof ugx === 'number' && ugx > 100) {
      if (rate && Math.abs(ugx - rate) / rate > 0.2) return;
      rate = ugx;
    }
  } catch {}
}
refreshRate();
setInterval(refreshRate, 3600000).unref();
const NETWORKS = { 'USDT-BEP20': process.env.AGRO_DEPOSIT_ADDRESS_BEP20, 'USDT-XLAYER': process.env.AGRO_DEPOSIT_ADDRESS_XLAYER, 'USDT-SOL': process.env.AGRO_DEPOSIT_ADDRESS_SOL };
const fail = (m, code = 400) => { throw Object.assign(new Error(m), { code }); };

module.exports = ({ db, post }, verify = chain.verifyCryptoDeposit) => {
  const assets = Object.keys(NETWORKS).filter(a => NETWORKS[a] && chain.isValidAddress(a, NETWORKS[a]));
  db.exec(`CREATE TABLE IF NOT EXISTS intents(id INTEGER PRIMARY KEY, user INT, asset TEXT, usd REAL, ugx INT,
    tx TEXT UNIQUE, status TEXT DEFAULT 'waiting', at INT)`);
  const q = s => db.prepare(s);

  function create(user, asset, ugx, limit) {
    if (!assets.includes(asset)) fail('Network not available');
    // Paid intents always count toward the daily cap; unpaid invoices only while
    // they are fresh, so abandoned ones cannot burn the limit for a whole day.
    const day = q('SELECT COUNT(*) n, COALESCE(SUM(ugx),0) s FROM intents WHERE user=? AND at>? AND (tx IS NOT NULL OR at>?)')
      .get(user, Date.now() - 86400000, Date.now() - 3600000);
    if (day.n >= 5 || day.s + ugx > limit) fail('Daily deposit limit reached');
    // A random, exact amount ties the payment to this player, so a copied TxID is useless to others.
    const usd = Math.round((Math.ceil((ugx / rate) * 100) / 100 + crypto.randomInt(1, 10000) / 1e6) * 1e6) / 1e6;
    const id = Number(q('INSERT INTO intents(user,asset,usd,ugx,at) VALUES(?,?,?,?,?)').run(user, asset, usd, ugx, Date.now()).lastInsertRowid);
    return { id, asset, address: NETWORKS[asset], send: usd.toFixed(6), ugx };
  }

  // All on-chain verification results are applied through one promise chain, so
  // two checks can never run their BEGIN IMMEDIATE blocks at the same time.
  let chainQ = Promise.resolve();
  const queued = fn => { chainQ = chainQ.then(fn, fn); return chainQ; };

  async function check(id) {
    const i = q("SELECT * FROM intents WHERE id=? AND status='waiting' AND tx IS NOT NULL").get(id);
    if (!i) return { status: 'closed' };
    const r = await verify({ asset: i.asset, txHash: i.tx, address: NETWORKS[i.asset] });
    if (!r.ok || !r.confirmed) return { status: 'checking', note: r.error };
    if (Math.abs(r.amountUsd - i.usd) > 5e-7) { q("UPDATE intents SET status='review' WHERE id=?").run(id); return { status: 'review' }; }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (q("UPDATE intents SET status='credited' WHERE id=? AND status='waiting'").run(id).changes) post(i.user, i.ugx, 'deposit', `tx:${i.asset}:${i.tx}`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { status: 'credited' };
  }

  async function claim(user, id, hash) {
    const i = q("SELECT * FROM intents WHERE id=? AND user=? AND status='waiting' AND at>?").get(id, user, Date.now() - 86400000);
    if (!i) fail('Deposit not found or expired');
    let tx = String(hash).trim();
    if (!chain.isValidTxHash(i.asset, tx)) fail('That is not a valid TxID');
    if (i.asset !== 'USDT-SOL') tx = tx.toLowerCase();
    // Only attach a transaction whose amount matches, so a wrong guess cannot block its owner.
    const r = await verify({ asset: i.asset, txHash: tx, address: NETWORKS[i.asset] });
    if (!r.ok) fail(r.error || 'Could not verify yet, try again');
    if (Math.abs(r.amountUsd - i.usd) > 5e-7) fail('Amount does not match this deposit. Contact support.');
    try { q('UPDATE intents SET tx=? WHERE id=?').run(tx, id); } catch { fail('TxID already used'); }
    return queued(() => check(id));
  }

  // The checker runs regardless of the rate's state at boot; the tick skips
  // itself while credits are disabled so it can pick up a late live rate.
  setInterval(() => queued(async () => {
    if (!(rate > 0 && assets.length > 0)) return;
    for (const r of q("SELECT id FROM intents WHERE status='waiting' AND tx IS NOT NULL ORDER BY random() LIMIT 20").all())
      await check(r.id).catch(e => console.error('check', r.id, e.message));
  }), 60000).unref();

  return { get enabled() { return rate > 0 && assets.length > 0; }, get rate() { return rate; }, assets, create, claim };
};
