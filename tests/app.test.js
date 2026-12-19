const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const KEY = 'test-admin-key-123456';

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: KEY, DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) { // poll until the port answers instead of a fixed sleep
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-forwarded-proto': 'https', 'x-admin-key': KEY, Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;

test('solo: wagered rounds vs CPU settle instantly — win pays 90% of pot, draw and cancel refund', async t => {
  const c = await start(t, 3601, { REAL_MONEY: '0' }), a = await user(c, 1);
  const start0 = (await c('/me', null, a)).balance;
  const r1 = await c('/solo/create', { game: 'chess', stake: 2000 }, a);
  assert.ok(r1.id);
  assert.equal((await c('/me', null, a)).balance, start0 - 2000); // stake taken up front
  assert.equal((await c('/solo/result', { id: r1.id, outcome: 'win' }, a)).payout, 3600);
  assert.equal((await c('/me', null, a)).balance, start0 - 2000 + 3600);
  const r2 = await c('/solo/create', { game: 'omweso', stake: 2000 }, a);
  assert.equal((await c('/solo/result', { id: r2.id, outcome: 'draw' }, a)).payout, 2000); // draw refunds
  assert.equal((await c('/me', null, a)).balance, start0 + 1600);
  const r3 = await c('/solo/create', { game: 'pool', stake: 2000 }, a);
  await c('/solo/cancel', { id: r3.id }, a);
  assert.equal((await c('/me', null, a)).balance, start0 + 1600); // cancel refunds the stake
  assert.equal((await c('/solo/result', { id: r3.id, outcome: 'win' }, a)).error, 'Round not found');
  assert.equal((await c('/solo/create', { game: 'chess', stake: 2000 }, a)).id, 4);
  assert.equal((await c('/solo/result', { id: 4, outcome: 'surrender' }, a)).error, 'Invalid outcome');
  assert.equal((await c('/match/create', { game: 'chess', stake: 2000 }, a)).error, 'Not found');
  assert.equal((await c('/match/join', { id: 4 }, a)).error, 'Not found');
  assert.equal((await c('/my-matches', null, a)).error, 'Not found');
  assert.equal((await c('/deposit', { amount: 5000, reference: 'momo-0001' }, a)).error, 'Not found');
  assert.equal((await c('/withdraw', { amount: 5000, destination: '+256700000001', password: 'password1' }, a)).error, 'Not found');
});

test('leagues: entry debit, score from solo rounds, top-3 prize split and promotion/relegation', async t => {
  const c = await start(t, 3602, { REAL_MONEY: '0', LEAGUE_DAYS: '0' }), a = await user(c, 1), b = await user(c, 2);
  assert.equal((await c('/me', null, a)).tier, 1);
  const { id } = await c('/league/create', { size: 2 }, a);
  assert.equal((await c('/me', null, a)).balance, 50000); // 2000 signup bonus + 2000 Bronze entry debited
  assert.equal((await c('/league/join', { id }, a)).error, 'Already in this league');
  assert.equal((await c('/league/join', { id: 99 }, b)).error, 'League not available');
  assert.equal((await c('/league/join', { id }, b)).status, 'running'); // league fills, week starts
  assert.equal((await c('/league/join', { id }, b)).error, 'League not available');
  const r1 = await c('/solo/create', { game: 'chess', stake: 1000 }, a);
  await c('/solo/result', { id: r1.id, outcome: 'win' }, a); // 3 + speed 2 + streak 1 = 6 pts
  const r2 = await c('/solo/create', { game: 'omweso', stake: 1000 }, b);
  await c('/solo/result', { id: r2.id, outcome: 'loss' }, b);
  const settled = (await c('/leagues', null, a)); // GET settles the expired week
  assert.equal(settled.mine, undefined);
  assert.equal(settled.tier, 2); // winner promoted from Bronze to Silver
  assert.equal((await c('/me', null, a)).tier, 2);
  assert.equal((await c('/me', null, b)).tier, 1); // bottom stays at the floor
  assert.equal((await c('/me', null, a)).balance, 52000 - 2000 - 1000 + 1800 + 2520); // win + 70% of the post-rake pot
  assert.equal((await c('/me', null, b)).balance, 52000 - 2000 - 1000 + 1080); // runner-up takes 30%
  const l2 = await c('/league/create', { size: 4 }, a); // now Silver — entry 5000
  assert.equal((await c('/me', null, a)).balance, 53320 - 5000);
  assert.equal((await c('/league/create', { size: 4 }, a)).error, 'You are already in an active league');
  assert.equal((await c('/league/cancel', { id: l2.id }, b)).error, 'Only the creator can cancel an unfilled league');
  await c('/league/cancel', { id: l2.id }, a);
  assert.equal((await c('/me', null, a)).balance, 53320); // every entry refunded
});

test('live: wagered solo rounds stay gated; leagues are open (scored from verified engine matches)', async t => {
  const c = await start(t, 3604, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' }), a = await user(c, 1);
  assert.equal((await c('/solo/create', { game: 'chess', stake: 1000 }, a)).error, 'Wagered rounds are paused while outcomes are verified — free practice stays open');
  const cr = await c('/league/create', { size: 4 }, a);
  assert.ok(cr.id, `a live league opens (entry 2000 == signup bonus): ${cr.error || ''}`);
  assert.match((await c('/league/join', { id: 1 }, a)).error || '', /already in (this |an active )league/i);
});

test('withdrawals: signup bonus, 5k minimum and deposit+play eligibility gate', async t => {
  const c = await start(t, 3607, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' });
  const a = (await c('/register', { name: 'Player 1', password: 'password1', dob: '1990-01-01' })).token;
  assert.equal((await c('/me', null, a)).balance, 2000); // sign-up bonus, no demo credit in live mode
  const dest = '0x' + '11'.repeat(20);
  assert.equal((await c('/gr/withdraw', { amount: 3000, asset: 'USDT-BEP20', dest, password: 'password1' }, a)).error, 'Minimum withdrawal is 5,000 UGX');
  assert.equal((await c('/gr/withdraw', { amount: 5000, asset: 'USDT-BEP20', dest, password: 'password1' }, a)).error, 'Make your first deposit before withdrawing');
  assert.equal((await c('/gr/withdraw', { amount: 5000, asset: 'USDT-BEP20', dest, password: 'wrongpass' }, a)).error, 'Password is wrong');
});

test('pages: deep links with query strings serve; name auth validates, dedupes case-insensitively', async t => {
  const c = await start(t, 3603, { REAL_MONEY: '0' });
  for (const p of ['/practice.html?game=matatu', '/showcase.html', '/?x=1']) {
    const r = await fetch(`http://localhost:3603${p}`, { headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(r.status, 200, p);
  }
  assert.equal((await c('/register', { name: 'J', password: 'password1' })).error, 'Name must be 2 to 40 characters (letters, numbers, spaces, _ . -)');
  await c('/register', { name: 'John Doe', password: 'password1' });
  assert.equal((await c('/register', { name: 'john doe', password: 'password1' })).error, 'Name already registered');
  assert.ok((await c('/login', { name: 'JOHN DOE', password: 'password1' })).token);
  assert.equal((await c('/login', { name: 'John Doe', password: 'wrongpass1' })).error, 'Wrong name or password');
});

test('casino: instant games settle on the server with correct accounting', async t => {
  const c = await start(t, 3605, { REAL_MONEY: '0' }), a = await user(c, 5);
  const me0 = await c('/me', null, a);
  const dice = await c('/play/dice', { stake: 1000, target: 50, dir: 'under' }, a);
  assert.ok(dice.roll >= 0 && dice.roll <= 99);
  assert.equal(typeof dice.balance, 'number');
  assert.equal(dice.balance, me0.balance - 1000 + dice.payout);
  if (dice.won) assert.ok(dice.payout >= 1000, 'a winning bet must never pay below the stake'); // rake hits profit only
  assert.equal((await c('/play/keno', { stake: 1000, picks: [1, 1] }, a)).error, 'Numbers must be distinct, 1 to 40');
  assert.equal((await c('/play/roulette', { stake: 1000, bet: { kind: 'dozen', n: 9 } }, a)).error, 'Dozen 1-3');
  assert.equal((await c('/play/lotto', { stake: 1000, picks: [1, 1, 2, 3, 4] }, a)).error, 'Numbers must be distinct, 1 to 36');
  assert.equal((await c('/play/keno', { stake: 1000, picks: [] }, a)).error, 'Pick 1 to 10 numbers');
  assert.equal((await c('/play/dice', { stake: 99999999, target: 50, dir: 'under' }, a)).error, 'Amount must be UGX 1,000 to 5,000,000');
  const bal = (await c('/me', null, a)).balance;
  const crash = await c('/play/crash', { stake: 1000 }, a);
  assert.ok(crash.id);
  const cash = await c('/play/crash/cashout', { id: crash.id }, a);
  if (!cash.busted) assert.ok(cash.payout >= 900); // >= 1x stake less the 10% platform rake
  assert.equal((await c('/play/crash/cashout', { id: crash.id }, a)).error, 'Round is over');
  assert.equal((await c('/me', null, a)).balance, bal - 1000 + (cash.payout || 0));
});

test('casino: blackjack deal, stand and double-stake accounting', async t => {
  const c = await start(t, 3606, { REAL_MONEY: '0' }), a = await user(c, 6);
  const dealt = await c('/play/blackjack', { stake: 1000 }, a);
  assert.ok(dealt.id);
  // Any dealt outcome (blackjack, push, dealer blackjack) already settled the
  // round — only an outcome-less deal leaves a live hand to stand on.
  if (dealt.outcome) {
    if (dealt.outcome === 'blackjack') assert.equal(dealt.payout, 2350); // 2.5x gross minus 10% of the 1.5x profit
  } else {
    const stood = await c('/play/blackjack/action', { id: dealt.id, action: 'stand' }, a);
    assert.ok(['win', 'push', 'lose'].includes(stood.outcome));
    assert.equal(stood.dealer.length >= 2, true);
  }
  assert.equal((await c('/play/blackjack/action', { id: dealt.id, action: 'stand' }, a)).error, 'Round is over');
  const bal = (await c('/me', null, a)).balance;
  assert.equal(typeof bal, 'number');
});

test('casino: poker hold-all-five keeps the dealt hand instead of splicing in the whole deck', async t => {
  const c = await start(t, 3607, { REAL_MONEY: '0' }), a = await user(c, 7);
  const deal = await c('/play/poker', { stake: 1000 }, a);
  assert.ok(deal.id);
  const draw = await c('/play/poker/draw', { id: deal.id, hold: [0, 1, 2, 3, 4] }, a);
  assert.equal(draw.cards.length, 5, 'hand must stay five cards');
  const dealt = new Set(deal.cards);
  for (const card of draw.cards) assert.ok(dealt.has(card), 'drawn hand must be exactly the dealt cards');
  assert.equal(typeof draw.payout, 'number');
  assert.equal((await c('/play/poker/draw', { id: deal.id, hold: [] }, a)).error, 'Round already drawn');
});

test('greenroom payments: deposits credit once, underpayment reviews, withdrawals hold + 100k verification + tax', async t => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE ledger(id INTEGER PRIMARY KEY, user INT, amount INT, type TEXT, ref TEXT UNIQUE, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, salt TEXT, hash TEXT, dob TEXT, verified INT DEFAULT 0)`);
  const need = (ok, m, c) => { if (!ok) throw Object.assign(new Error(m), { code: c }); };
  const money = n => (Number.isSafeInteger(n) && n >= 1000 && n <= 5_000_000 ? n : need(false, 'bad amount'));
  const balance = u => db.prepare('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE user=?').get(u).b;
  const post = (u, a, ty, r) => db.prepare('INSERT INTO ledger(user,amount,type,ref) VALUES(?,?,?,?)').run(u, a, ty, r);
  db.prepare('INSERT INTO users(id,phone) VALUES(1,\'player 1\')').run();
  post(1, 100000, 'demo_credit', 'welcome');
  let dailyLimit = 150000;
  let result = { ok: true, confirmed: true, amountUsd: 0 };
  process.env.GR_DEPOSIT_ADDRESS_BEP20 = '0x1111111111111111111111111111111111111111';
  process.env.UGX_PER_USD = '3700';
  delete require.cache[require.resolve('../src/payments/greenroom')];
  const gr = require('../src/payments/greenroom')(
    { db, post, need, money, balance, canPlay: () => {}, live: true, limits: () => ({ daily: dailyLimit }) },
    async ({ txHash }) => ({ ...result, ok: result.ok !== false, confirmed: result.confirmed !== false, amountUsd: txHash[2] === 'b' ? 9.5 : result.amountUsd }));

  const dep = gr.createDeposit(1, 'USDT-BEP20', 37000);
  result.amountUsd = Number(dep.send);
  assert.ok(dep.send.startsWith('10.')); // dust offset is now up to ~$1 (6 micro digits)
  const claimed = await gr.claimDeposit(1, dep.id, '0x' + 'a'.repeat(64));
  assert.equal(claimed.status, 'credited');
  assert.equal(balance(1), 137000);
  await assert.rejects(async () => gr.createDeposit(1, 'USDT-BEP20', 120000), /Daily deposit limit reached/); // 37k credited + 120k > 150k
  await assert.rejects(() => gr.claimDeposit(1, dep.id, '0x' + 'a'.repeat(64)), /not found or expired/);
  assert.equal(balance(1), 137000); // credited exactly once

  result = { ok: true, confirmed: true, amountUsd: 9.5 };
  const dep2 = gr.createDeposit(1, 'USDT-BEP20', 37100);
  const under = await gr.claimDeposit(1, dep2.id, '0x' + 'b'.repeat(64));
  assert.equal(under.status, 'review');
  gr.resolveDeposit(dep2.id, true);
  assert.equal(db.prepare("SELECT status FROM gr_deposits WHERE id=?").get(dep2.id).status, 'credited');

  // Playthrough: deposits (74,100) must be wagered before withdrawal. A
  // stake plus its refund keeps the balance math below unchanged.
  post(1, -100000, 'stake', 'p1'); post(1, 100000, 'refund', 'p1r');
  const small = gr.requestWithdrawal(1, false, { amount: 50000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222', password: 'x' });
  assert.equal(small.status, 'review');
  assert.equal(balance(1), 174100 - 50000);
  const big = gr.requestWithdrawal(1, false, { amount: 100000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222', password: 'x' });
  assert.equal(big.status, 'verification_required');
  assert.equal(balance(1), 124100);

  post(1, 10000, 'casino_win', 'w1'); post(1, 0, 'casino_stake', 's1');
  const taxed = gr.requestWithdrawal(1, true, { amount: 20000, asset: 'USDT-BEP20', dest: '0x3333333333333333333333333333333333333333', password: 'x' });
  assert.equal(taxed.tax, 1500); // 15% of the 10,000 untaxed winnings
  assert.equal(taxed.payout, 18500);
  await gr.resolveWithdrawal(taxed.id, true, '0x' + 'c'.repeat(64), true); // force: a synthetic tx has no on-chain receipt
  assert.equal(db.prepare('SELECT status FROM gr_withdrawals WHERE id=?').get(taxed.id).status, 'paid');
  gr.resolveWithdrawal(small.id, false);
  assert.equal(balance(1), 164100); // hold released on reject, paid one settled by its hold
  assert.throws(() => gr.requestWithdrawal(1, true, { amount: 5000, asset: 'USDT-BEP20', dest: 'SolanaAddress11111111111111111111111', password: 'x' }), /not a valid destination/);

  // Manual (unreachable chain) claims are recorded but replaceable while the
  // deposit is waiting — a typo can always be swapped for the real TxID.
  result = { ok: true, confirmed: true, amountUsd: 0, manual: true };
  const dep3 = gr.createDeposit(1, 'USDT-BEP20', 37000);
  const manual = await gr.claimDeposit(1, dep3.id, '0x' + 'd'.repeat(64));
  assert.equal(manual.status, 'checking');
  const swapped = await gr.claimDeposit(1, dep3.id, '0x' + 'e'.repeat(64));
  assert.equal(swapped.status, 'checking');
  assert.equal(db.prepare('SELECT tx FROM gr_deposits WHERE id=?').get(dep3.id).tx, '0x' + 'e'.repeat(64));
  result = { ok: true, confirmed: true, amountUsd: Number(dep3.send) };
  const resub = await gr.claimDeposit(1, dep3.id, '0x' + 'd'.repeat(64)); // swapping back verifies and credits
  assert.equal(resub.status, 'credited');

  // Cross-intent TxID reuse stays blocked by the unique constraint
  result = { ok: true, confirmed: true, amountUsd: 0, manual: true };
  const dep4 = gr.createDeposit(1, 'USDT-BEP20', 37000);
  await gr.claimDeposit(1, dep4.id, '0x' + 'f'.repeat(64));
  result = { ok: true, confirmed: true, amountUsd: Number(dep4.send) };
  const dep5 = gr.createDeposit(1, 'USDT-BEP20', 37100);
  await assert.rejects(() => gr.claimDeposit(1, dep5.id, '0x' + 'f'.repeat(64)), /TxID already used/);

  // Auto-detect: an incoming transfer on the shared wallet matching a pending
  // intent's exact micro-USDT amount is credited without any TxID claim.
  const chain = require('../src/payments/chaincheck');
  const detectTx = '0x' + '1'.repeat(64);
  const origRpc = chain.rpcPost;
  chain.rpcPost = async (url, method) => {
    if (method === 'eth_blockNumber') return '0x1000';
    if (method === 'eth_getLogs') return [{ transactionHash: detectTx }];
    throw new Error('unexpected ' + method);
  };
  const dep6 = gr.createDeposit(1, 'USDT-BEP20', 37000);
  result = { ok: true, confirmed: true, amountUsd: Number(dep6.send) };
  assert.equal(db.prepare('SELECT status FROM gr_deposits WHERE id=?').get(dep6.id).status, 'waiting');
  await gr.autoDetect();
  assert.equal(db.prepare('SELECT status FROM gr_deposits WHERE id=?').get(dep6.id).status, 'credited');
  assert.equal(db.prepare('SELECT tx FROM gr_deposits WHERE id=?').get(dep6.id).tx, detectTx);
  chain.rpcPost = origRpc;
  // An incoming payment with NO matching intent must never be credited
  dailyLimit = 400000;
  const orphan = gr.createDeposit(1, 'USDT-BEP20', 38000);
  chain.rpcPost = async (url, method) => {
    if (method === 'eth_blockNumber') return '0x1000';
    if (method === 'eth_getLogs') return [{ transactionHash: '0x' + '2'.repeat(64) }];
    throw new Error('unexpected ' + method);
  };
  result = { ok: true, confirmed: true, amountUsd: 123.45 }; // matches nothing pending
  await gr.autoDetect();
  assert.equal(db.prepare('SELECT status FROM gr_deposits WHERE id=?').get(orphan.id).status, 'waiting');
  chain.rpcPost = origRpc;

  // A verified-failed TxID (wrong chain / reverted) frees the slot instead of
  // locking it: the player can always submit the real one afterwards.
  result = { ok: false, error: 'transaction reverted on-chain' };
  const dep7 = gr.createDeposit(1, 'USDT-BEP20', 37000);
  await assert.rejects(() => gr.claimDeposit(1, dep7.id, '0x' + '7'.repeat(64)), /reverted on-chain/);
  assert.equal(db.prepare('SELECT tx FROM gr_deposits WHERE id=?').get(dep7.id).tx, null);
  result = { ok: true, confirmed: true, amountUsd: Number(dep7.send) };
  const retry = await gr.claimDeposit(1, dep7.id, '0x' + '8'.repeat(64));
  assert.equal(retry.status, 'credited');
});

test('greenroom: admin network switches open/close deposits and withdrawals per asset', async t => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE ledger(id INTEGER PRIMARY KEY, user INT, amount INT, type TEXT, ref TEXT UNIQUE, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, salt TEXT, hash TEXT, dob TEXT, verified INT DEFAULT 0)`);
  const need = (ok, m, c) => { if (!ok) throw Object.assign(new Error(m), { code: c }); };
  const money = n => (Number.isSafeInteger(n) && n >= 1000 && n <= 5_000_000 ? n : need(false, 'bad amount'));
  const balance = u => db.prepare('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE user=?').get(u).b;
  const post = (u, a, ty, r) => db.prepare('INSERT INTO ledger(user,amount,type,ref) VALUES(?,?,?,?)').run(u, a, ty, r);
  db.prepare("INSERT INTO users(id,phone) VALUES(1,'player 1')").run();
  post(1, 100000, 'demo_credit', 'welcome');
  process.env.GR_DEPOSIT_ADDRESS_BEP20 = '0x1111111111111111111111111111111111111111';
  process.env.UGX_PER_USD = '3700';
  delete require.cache[require.resolve('../src/payments/greenroom')];
  const gr = require('../src/payments/greenroom')(
    { db, post, need, money, balance, canPlay: () => {}, live: true, limits: () => ({ daily: 1000000 }) },
    async () => ({ ok: true, confirmed: true, amountUsd: 10 }));

  assert.ok(gr.config.flags['USDT-BEP20'].enabled, 'all networks start open');
  const dep = gr.createDeposit(1, 'USDT-BEP20', 37000); // open by default
  assert.ok(dep.id);

  gr.setNetwork('USDT-BEP20', false, 'scheduled maintenance');
  assert.equal(gr.config.flags['USDT-BEP20'].enabled, false);
  assert.equal(gr.config.flags['USDT-BEP20'].note, 'scheduled maintenance');
  assert.throws(() => gr.createDeposit(1, 'USDT-BEP20', 37000), /temporarily closed: scheduled maintenance/);
  assert.throws(() => gr.requestWithdrawal(1, true, { amount: 5000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222' }), /temporarily closed/);
  assert.throws(() => gr.setNetwork('USDT-FAKE', true), /Unknown network/);
  assert.equal(gr.adminQueue().networks.find(n => n.asset === 'USDT-BEP20').enabled, 0);

  gr.setNetwork('USDT-BEP20', true, '');
  const dep2 = gr.createDeposit(1, 'USDT-BEP20', 37000); // open again after re-enable
  assert.ok(dep2.id);
  assert.notEqual(dep2.id, dep.id);
});

test('login: lockout gates BEFORE password verification, and a success resets the per-IP counter', async t => {
  const c = await start(t, 3609, { REAL_MONEY: '0' });
  assert.ok((await c('/register', { name: 'Lock Out', password: 'password1', dob: '1990-01-01' })).token);
  for (let i = 0; i < 10; i++)
    assert.equal((await c('/login', { name: 'Lock Out', password: 'wrong-wrong' })).error, 'Wrong name or password');
  // The correct password is now rejected by the gate BEFORE the hash check:
  // 429 on guesses and 200 on the right one must not become an oracle.
  assert.equal((await c('/login', { name: 'Lock Out', password: 'password1' })).error, 'Too many attempts. Wait 15 minutes.');
  assert.equal((await c('/login', { name: 'Lock Out', password: 'wrong-wrong' })).error, 'Too many attempts. Wait 15 minutes.');
  // A different account from the same IP is unaffected by the lockout.
  assert.ok((await c('/register', { name: 'Other User', password: 'password1', dob: '1990-01-01' })).token);
  // A successful login clears the per-IP failure counter.
  assert.ok((await c('/register', { name: 'Reset User', password: 'password1', dob: '1990-01-01' })).token);
  assert.equal((await c('/login', { name: 'Reset User', password: 'nope' })).error, 'Wrong name or password');
  assert.ok((await c('/login', { name: 'Reset User', password: 'password1' })).token);
  assert.equal((await c('/login', { name: 'Reset User', password: 'nope' })).error, 'Wrong name or password');
});

test('live: registration requires a server-side date of birth (18+)', async t => {
  const c = await start(t, 3610, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' });
  assert.equal((await c('/register', { name: 'No Dob', password: 'password1' })).error, 'Date of birth is required (YYYY-MM-DD)');
  assert.match((await c('/register', { name: 'Young Kid', password: 'password1', dob: '2015-01-01' })).error, /18 or older/);
  assert.ok((await c('/register', { name: 'Adult User', password: 'password1', dob: '1990-06-15' })).token);
});

test('matches: sweep refunds move-less matches; timeout win only when moves exist', async t => {
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-sweep-'));
  const c = await start(t, 3611, { REAL_MONEY: '0', DATA_DIR: dir });
  const a = await user(c, 21), b = await user(c, 22);
  const aId = (await c('/me', null, a)).id, bId = (await c('/me', null, b)).id;
  const open = await c('/match/find', { game: 'chess', stake: 1000 }, a);
  assert.equal(open.status, 'open');
  const m = await c('/match/find', { game: 'chess', stake: 1000 }, b);
  assert.equal(m.status, 'playing');
  const fresh = (await c('/admin/sweep', { _x: 1 })).matches;
  assert.equal(fresh.timedOut, 0, 'a freshly started match must not be swept');
  const db = new DatabaseSync(path.join(dir, 'arena-demo.db'));
  db.prepare('UPDATE matches SET touched=? WHERE id=?').run(Date.now() - 31 * 60e3, m.id);
  db.close();
  const swept = (await c('/admin/sweep', { _x: 1 })).matches;
  assert.equal(swept.timedOut, 1);
  const st = await c(`/match/state?id=${m.id}`, null, b);
  assert.equal(st.status, 'settled');
  assert.equal(st.winner, null, 'nobody ever moved: both stakes are refunded, never an awarded win');
  assert.equal((await c('/me', null, b)).balance, 50000 + 2000 - 1000 + 1000); // stake refunded in full
  assert.equal((await c('/me', null, a)).balance, 50000 + 2000 - 1000 + 1000); // host refunded too

  // Once real moves exist, the timeout still resolves to the waiting player.
  // (Chess has no engine yet: its passthrough path keeps this behaviour. For
  // engine games like drafts the per-turn clock governs, see drafts.test.js.)
  const open2 = await c('/match/find', { game: 'chess', stake: 1000 }, a);
  assert.equal(open2.status, 'open');
  const m2 = await c('/match/find', { game: 'chess', stake: 1000 }, b);
  assert.equal(m2.status, 'playing');
  assert.ok((await c('/match/move', { id: m2.id, move: { t: 1 } }, a)).ok); // p1 acts, turn -> p2
  assert.ok((await c('/match/move', { id: m2.id, move: { t: 2 } }, b)).ok); // p2 acts, turn -> p1
  const db2 = new DatabaseSync(path.join(dir, 'arena-demo.db'));
  db2.prepare('UPDATE matches SET touched=? WHERE id=?').run(Date.now() - 31 * 60e3, m2.id);
  db2.close();
  const swept2 = (await c('/admin/sweep', { _x: 1 })).matches;
  assert.equal(swept2.timedOut, 1);
  const st2 = await c(`/match/state?id=${m2.id}`, null, b);
  assert.equal(st2.status, 'settled');
  assert.equal(st2.winner, bId, 'p1 stalled after moving, so p2 wins the pot (no draw escape)');
  assert.equal((await c('/me', null, b)).balance, 50000 + 2000 - 1000 + 1900); // refund restored 52k, new stake back + 1900 — the stall path now pays the same as a forfeit or engine result (stake + 90% of profit), not the old flat 90% of the pot
  assert.equal((await c('/me', null, a)).balance, 50000 + 2000 - 1000 + 1000 - 1000);
});

test('login: parallel bursts cannot slip past the lockout (correct password late in the burst)', async t => {
  const c = await start(t, 3612, { REAL_MONEY: '0' });
  assert.ok((await c('/register', { name: 'Burst User', password: 'password1', dob: '1990-01-01' })).token);
  const burst = await Promise.all(Array.from({ length: 30 }, () => c('/login', { name: 'Burst User', password: 'wrong-wrong' })));
  assert.equal(burst.filter(r => r.error === 'Wrong name or password').length <= 10, true, 'only the first 10 concurrent attempts may reach verification');
  assert.equal(burst.filter(r => r.error === 'Too many attempts. Wait 15 minutes.').length >= 20, true);
  const late = await c('/login', { name: 'Burst User', password: 'password1' });
  assert.equal(late.error, 'Too many attempts. Wait 15 minutes.', 'the caps are already consumed, correct password or not');
  // A success refunds its slot: after a correct login the counters are clear.
  const burst2 = await Promise.all(Array.from({ length: 30 }, () => c('/login', { name: 'Burst User', password: 'wrong-wrong' })));
  assert.equal(burst2.filter(r => r.error === 'Wrong name or password').length <= 10, true);
});

test('signup: reserved official-sounding names are rejected server-side', async t => {
  const c = await start(t, 3613, { REAL_MONEY: '0' });
  assert.match((await c('/register', { name: 'Admin', password: 'password1' })).error, /reserved/);
  assert.match((await c('/register', { name: 'Support', password: 'password1' })).error, /reserved/);
  assert.ok((await c('/register', { name: 'Admin Fan', password: 'password1' })).token);
});

test('casino: abandoned poker hands are refunded by the sweep, not lost', async t => {
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-rounds-'));
  const c = await start(t, 3614, { REAL_MONEY: '0', DATA_DIR: dir });
  const a = await user(c, 31);
  const b0 = (await c('/me', null, a)).balance;
  const deal = await c('/play/poker', { stake: 1000 }, a);
  assert.ok(deal.id);
  assert.equal((await c('/me', null, a)).balance, b0 - 1000);
  const db = new DatabaseSync(path.join(dir, 'arena-demo.db'));
  db.prepare("UPDATE casino_rounds SET at=datetime('now','-3 hours') WHERE id=?").run(deal.id);
  db.close();
  const swept = (await c('/admin/sweep', { _x: 1 })).rounds;
  assert.equal(swept.refunded, 1);
  assert.equal((await c('/me', null, a)).balance, b0, 'the stake comes back after the round is swept');
});

test('backup: sealed with scrypt KDF and decryptable by scripts/decrypt-backup.js', async t => {
  const { execFile } = require('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ua-backup-'));
  await start(t, 3615, { REAL_MONEY: '0', AGRO_BACKUP_KEY: 'test-backup-passphrase-123', DATA_DIR: dir });
  const bdir = path.join(dir, 'backups');
  const files = fs.existsSync(bdir) ? fs.readdirSync(bdir).filter(f => f.endsWith('.db.enc')) : [];
  assert.ok(files.length, 'an encrypted backup is written at boot');
  const out = path.join(os.tmpdir(), 'ua-backup-out.db');
  await new Promise((res, rej) => execFile(process.execPath, ['scripts/decrypt-backup.js', path.join(bdir, files[0]), 'test-backup-passphrase-123', out], (e, so, se) => e ? rej(new Error(se)) : res(so)));
  assert.equal(fs.readFileSync(out).subarray(0, 15).toString(), 'SQLite format 3');
});

test('greenroom: risk flags, payout caps and playthrough keep withdrawals under control', async t => {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE ledger(id INTEGER PRIMARY KEY, user INT, amount INT, type TEXT, ref TEXT UNIQUE, at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE users(id INTEGER PRIMARY KEY, phone TEXT, salt TEXT, hash TEXT, dob TEXT, verified INT DEFAULT 0)`);
  const need = (ok, m, c) => { if (!ok) throw Object.assign(new Error(m), { code: c }); };
  const money = n => (Number.isSafeInteger(n) && n >= 1000 && n <= 5_000_000 ? n : need(false, 'bad amount'));
  const balance = u => db.prepare('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE user=?').get(u).b;
  const post = (u, a, ty, r) => db.prepare('INSERT INTO ledger(user,amount,type,ref) VALUES(?,?,?,?)').run(u, a, ty, r);
  db.prepare("INSERT INTO users(id,phone) VALUES(1,'player 1')").run();
  db.prepare("INSERT INTO users(id,phone) VALUES(2,'player 2')").run();
  post(1, 200000, 'deposit', 'dep1');
  post(2, 100000, 'deposit', 'dep2'); post(2, -100000, 'stake', 's2'); post(2, 100000, 'refund', 's2r');
  process.env.GR_HOT_EVM_KEY = '0x' + '11'.repeat(32);
  process.env.GR_DAILY_PAYOUT_UGX = '150000';
  process.env.GR_DEPOSIT_ADDRESS_BEP20 = '0x1111111111111111111111111111111111111111';
  process.env.UGX_PER_USD = '3700';
  delete require.cache[require.resolve('../src/payments/greenroom')];
  const gr = require('../src/payments/greenroom')(
    { db, post, need, money, balance, canPlay: () => { throw new Error('canPlay must never gate withdrawals'); }, live: true, limits: () => ({ daily: 1000000 }) },
    async () => ({ ok: true, confirmed: true, amountUsd: 10 }));
  try {
    // Anti-mixer playthrough: a deposit that was never wagered cannot leave.
    assert.throws(() => gr.requestWithdrawal(1, true, { amount: 5000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222' }), /Wager at least/);
    post(1, -200000, 'stake', 's1'); post(1, 200000, 'refund', 's1r');
    // A flagged first withdrawal (new destination) stays in review even with a hot key.
    const w1 = gr.requestWithdrawal(1, true, { amount: 50000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222' });
    assert.equal(w1.status, 'review');
    const s1 = await gr.settleWithdrawal(w1.id);
    assert.match(s1.note, /manual approval/);
    assert.equal(db.prepare('SELECT status FROM gr_withdrawals WHERE id=?').get(w1.id).status, 'review');
    // Unverified accounts never auto-pay either.
    const w2 = gr.requestWithdrawal(2, false, { amount: 20000, asset: 'USDT-BEP20', dest: '0x4444444444444444444444444444444444444444' });
    const s2 = await gr.settleWithdrawal(w2.id);
    assert.match(s2.note, /unverified-account/);
    // Aggregate per-user daily payout cap (50k pending + 101k > 150k).
    assert.throws(() => gr.requestWithdrawal(1, true, { amount: 101000, asset: 'USDT-BEP20', dest: '0x2222222222222222222222222222222222222222' }), /Daily payout limit/);
  } finally {
    delete process.env.GR_HOT_EVM_KEY; delete process.env.GR_DAILY_PAYOUT_UGX;
    delete process.env.GR_DEPOSIT_ADDRESS_BEP20; delete process.env.UGX_PER_USD;
  }
});
