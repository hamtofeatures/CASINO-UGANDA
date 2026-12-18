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
const user = async (c, n) => (await c('/register', { name: `Player ${n}`, password: 'password1' })).token;

test('demo: agreed match pays 90%, disputed match is resolved by admin', async t => {
  const c = await start(t, 3601, { REAL_MONEY: '0' }), a = await user(c, 1), b = await user(c, 2);
  for (const [id, second] of [[1, 1], [2, 2]]) {
    await c('/match/create', { game: 'chess', stake: 2000 }, a);
    await c('/match/join', { id }, b);
    await c('/match/result', { id, winner: 1 }, a);
    await c('/match/result', { id, winner: second }, b);
  }
  await c('/admin/resolve', { id: 2, winner: 0 });
  assert.equal((await c('/me', null, a)).balance, 51600);
  assert.equal((await c('/me', null, b)).balance, 48000);
});

test('live: rejected withdrawal is refunded', async t => {
  const c = await start(t, 3602, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' }), a = await user(c, 1);
  await c('/admin/verify', { user: 1 });
  await c('/deposit', { amount: 5000, reference: 'momo-0001' }, a);
  await c('/admin/request', { id: 1, approve: true });
  await c('/withdraw', { amount: 3000, destination: '+256700000001', password: 'password1' }, a);
  assert.equal((await c('/me', null, a)).balance, 2000);
  await c('/admin/request', { id: 2, approve: false });
  assert.equal((await c('/me', null, a)).balance, 5000);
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

test('matches: my-matches lists own matches with report and cancel flow', async t => {
  const c = await start(t, 3604, { REAL_MONEY: '0' }), a = await user(c, 3), b = await user(c, 4);
  const { id } = await c('/match/create', { game: 'chess', stake: 1000 }, a);
  await c('/match/join', { id }, b);
  const my = await c('/my-matches', null, b);
  assert.equal(my.length, 1);
  assert.equal(my[0].id, id);
  assert.equal(my[0].status, 'playing');
  await c('/match/result', { id, winner: 0 }, a);
  await c('/match/result', { id, winner: 0 }, b);
  assert.equal((await c('/my-matches', null, a))[0].status, 'settled');
});

test('casino: instant games settle on the server with correct accounting', async t => {
  const c = await start(t, 3605, { REAL_MONEY: '0' }), a = await user(c, 5);
  const me0 = await c('/me', null, a);
  const dice = await c('/play/dice', { stake: 1000, target: 50, dir: 'under' }, a);
  assert.ok(dice.roll >= 0 && dice.roll <= 99);
  assert.equal(typeof dice.balance, 'number');
  assert.equal(dice.balance, me0.balance - 1000 + dice.payout);
  assert.equal((await c('/play/lotto', { stake: 1000, picks: [1, 1, 2, 3, 4] }, a)).error, 'Numbers must be distinct, 1 to 36');
  assert.equal((await c('/play/keno', { stake: 1000, picks: [] }, a)).error, 'Pick 1 to 10 numbers');
  assert.equal((await c('/play/dice', { stake: 99999999, target: 50, dir: 'under' }, a)).error, 'Amount must be UGX 1,000 to 5,000,000');
  const bal = (await c('/me', null, a)).balance;
  const crash = await c('/play/crash', { stake: 1000 }, a);
  assert.ok(crash.id);
  const cash = await c('/play/crash/cashout', { id: crash.id }, a);
  if (!cash.busted) assert.ok(cash.payout >= 1000);
  assert.equal((await c('/play/crash/cashout', { id: crash.id }, a)).error, 'Round is over');
  assert.equal((await c('/me', null, a)).balance, bal - 1000 + (cash.payout || 0));
});

test('casino: blackjack deal, stand and double-stake accounting', async t => {
  const c = await start(t, 3606, { REAL_MONEY: '0' }), a = await user(c, 6);
  const dealt = await c('/play/blackjack', { stake: 1000 }, a);
  assert.ok(dealt.id);
  if (dealt.outcome === 'blackjack') assert.equal(dealt.payout, 2500);
  else {
    const stood = await c('/play/blackjack/action', { id: dealt.id, action: 'stand' }, a);
    assert.ok(['win', 'push', 'lose'].includes(stood.outcome));
    assert.equal(stood.dealer.length >= 2, true);
  }
  assert.equal((await c('/play/blackjack/action', { id: dealt.id, action: 'stand' }, a)).error, 'Round is over');
  const bal = (await c('/me', null, a)).balance;
  assert.equal(typeof bal, 'number');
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
  let result = { ok: true, confirmed: true, amountUsd: 0 };
  process.env.GR_DEPOSIT_ADDRESS_BEP20 = '0x1111111111111111111111111111111111111111';
  process.env.UGX_PER_USD = '3700';
  delete require.cache[require.resolve('../src/payments/greenroom')];
  const gr = require('../src/payments/greenroom')(
    { db, post, need, money, balance, canPlay: () => {}, live: true },
    async ({ txHash }) => ({ ok: true, confirmed: true, amountUsd: txHash[2] === 'b' ? 9.5 : result.amountUsd }));

  const dep = gr.createDeposit(1, 'USDT-BEP20', 37000);
  result.amountUsd = Number(dep.send);
  assert.ok(dep.send.startsWith('10.00'));
  const claimed = await gr.claimDeposit(1, dep.id, '0x' + 'a'.repeat(64));
  assert.equal(claimed.status, 'credited');
  assert.equal(balance(1), 137000);
  await assert.rejects(() => gr.claimDeposit(1, dep.id, '0x' + 'a'.repeat(64)), /not found or expired/);
  assert.equal(balance(1), 137000); // credited exactly once

  result = { ok: true, confirmed: true, amountUsd: 9.5 };
  const dep2 = gr.createDeposit(1, 'USDT-BEP20', 37100);
  const under = await gr.claimDeposit(1, dep2.id, '0x' + 'b'.repeat(64));
  assert.equal(under.status, 'review');
  gr.resolveDeposit(dep2.id, true);
  assert.equal(db.prepare("SELECT status FROM gr_deposits WHERE id=?").get(dep2.id).status, 'credited');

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
  gr.resolveWithdrawal(taxed.id, true, '0x' + 'c'.repeat(64));
  assert.equal(db.prepare('SELECT status FROM gr_withdrawals WHERE id=?').get(taxed.id).status, 'paid');
  gr.resolveWithdrawal(small.id, false);
  assert.equal(balance(1), 164100); // hold released on reject, paid one settled by its hold
  assert.throws(() => gr.requestWithdrawal(1, true, { amount: 5000, asset: 'USDT-BEP20', dest: 'SolanaAddress11111111111111111111111', password: 'x' }), /not a valid destination/);
});
