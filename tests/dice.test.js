// Dice as the reference template: shared payout math, charge exposure, and
// ledger-based session net (solo wins post as type 'win').
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-dice-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': 'test-admin-key-123456', Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Dice Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;

test('payout: shared math charges the profit only and never pays below the stake', t => {
  delete require.cache[require.resolve('../src/payout')];
  const pay = require('../src/payout');
  assert.equal(pay.RAKE, 0.1);
  assert.equal(pay.gross(1000, 1.98), 1980);
  assert.equal(pay.net(1000, 1.98), 1882); // 1980 − floor(980 × 0.1)
  assert.equal(pay.net(1000, 49.5), 44650); // 49500 − floor(48500 × 0.1)
  for (const mult of [1.0001, 1.0102, 2, 80, 49.5]) {
    assert.ok(pay.net(1000, mult) >= 1000, 'a win can never pay below the stake');
  }
  assert.equal(pay.net(1000, 1), 1000); // break-even: no profit, no charge
});

test('payout: PLATFORM_RAKE_PCT=0 disables the charge', t => {
  process.env.PLATFORM_RAKE_PCT = '0';
  delete require.cache[require.resolve('../src/payout')];
  const pay = require('../src/payout');
  assert.equal(pay.RAKE, 0);
  assert.equal(pay.net(1000, 1.98), 1980);
  delete process.env.PLATFORM_RAKE_PCT;
  delete require.cache[require.resolve('../src/payout')];
});

test('payout: ratio multipliers are exact — no 1 UGX float loss on dice wins', () => {
  const pay = require('../src/payout');
  // the old float path: floor(1150 × (99 / 23)) = 4949, the exact answer is 4950
  assert.equal(pay.gross(1150, 99 / 23), 4949, 'documents the float rounding the ratio path avoids');
  assert.equal(pay.grossRatio(1150, 99, 23), 4950);
  for (let ch = 1; ch <= 98; ch++) {
    for (let stake = 1000; stake <= 5_000_000; stake += stake < 50_000 ? 13 : 4999) {
      const exact = Number((BigInt(stake) * 99n) / BigInt(ch)); // exact integer division
      assert.equal(pay.grossRatio(stake, 99, ch), exact, `stake ${stake} chance ${ch}`);
    }
  }
});

test('dice: charge-exposed config, verified payouts, input guards and ledger accounting', async t => {
  const c = await start(t, 3621, { REAL_MONEY: '0' }), a = await user(c, 1);
  const cfg = await c('/config', null, a);
  assert.equal(cfg.chargePct, 10, 'the UI must read the charge from /config, never hard-code it');
  const pay = require('../src/payout');

  let bal = (await c('/me', null, a)).balance, staked = 0, wonSum = 0, wins = 0, losses = 0;
  for (const [target, dir] of [[50, 'under'], [50, 'over'], [98, 'under'], [2, 'over'], [90, 'under']]) {
    const d = await c('/play/dice', { stake: 1000, target, dir }, a);
    assert.ok(typeof d.roll === 'number' && d.roll >= 0 && d.roll <= 99);
    assert.equal(d.winChance, dir === 'over' ? 99 - target : target);
    const exactGross = Number((1000n * 99n) / BigInt(d.winChance));
    const expected = d.won ? exactGross - Math.floor(Math.max(0, exactGross - 1000) * pay.RAKE) : 0;
    assert.equal(d.payout, expected, `charged payout must equal the shared math (target ${target} ${dir})`);
    staked += 1000; wonSum += d.payout;
    d.won ? wins++ : losses++;
  }
  const after = (await c('/me', null, a)).balance;
  assert.equal(after, 52000 - staked + wonSum, 'balance movement must equal stakes minus charged payouts');
  assert.ok(wins + losses === 5);

  assert.match((await c('/play/dice', { stake: 1000, target: 1, dir: 'under' }, a)).error, /Target must be 2 to 98/);
  assert.match((await c('/play/dice', { stake: 1000, target: 99, dir: 'under' }, a)).error, /Target must be 2 to 98/);
  assert.match((await c('/play/dice', { stake: 1000, target: 50, dir: 'side' }, a)).error, /Pick over or under/);
  assert.match((await c('/play/dice', { stake: 500, target: 50, dir: 'under' }, a)).error, /Amount must be/);
});

test('session net: solo wins (type win) count toward the ledger-based session net', async t => {
  const c = await start(t, 3622, { REAL_MONEY: '0' }), a = await user(c, 2);
  const since = '2000-01-01 00:00:00';
  assert.equal((await c(`/me?since=${encodeURIComponent(since)}`, null, a)).sessionNet, 0);

  const r = await c('/solo/create', { game: 'chess', stake: 2000 }, a);
  const res = await c('/solo/result', { id: r.id, outcome: 'win' }, a);
  assert.equal(res.payout, 3600); // 90% of the post-rake pot, posted as type 'win'

  const d = await c(`/me?since=${encodeURIComponent(since)}`, null, a);
  assert.equal(d.sessionNet, 1600, 'stake −2000 plus win +3600: solo wins must count');
  assert.equal(d.balance, 52000 - 2000 + 3600);
});

test('dice info surface: the RTP lives behind the (i) sheet, not the main screen', t => {
  const fs2 = fs.readFileSync('public/app.js', 'utf8');
  const ui = fs2.slice(fs2.indexOf('dice: () => wrap'), fs2.indexOf('slots: () => wrap'));
  assert.ok(ui.includes("sheet('diceinfo')"), 'the dice screen links its (i) sheet');
  assert.ok(fs2.includes('diceinfo'), 'the diceinfo sheet exists');
});

test('legacy demo route POST /dice is gone; only /play/dice exists', async t => {
  const c = await start(t, 3623, { REAL_MONEY: '0' }), a = await user(c, 1);
  const r = await c('/dice', { stake: 1000, pick: 'low' }, a);
  assert.ok(!('roll' in r), 'the legacy demo route must not return a roll');
  assert.ok(r.error, 'an unknown route must be rejected');
  const bal = (await c('/me', null, a)).balance;
  assert.equal(bal, 52000, 'no stake may be taken by a removed route');
});

test('numbers: invalid mode/pick is rejected before the stake is debited', async t => {
  const c = await start(t, 3624, { REAL_MONEY: '0' }), a = await user(c, 1);
  assert.match((await c('/play/numbers', { stake: 1000, mode: 'side', pick: 'odd' }, a)).error, /Pick digit or oddEven/);
  assert.match((await c('/play/numbers', { stake: 1000, mode: 'digit', pick: 42 }, a)).error, /Pick a digit 0-9/);
  assert.match((await c('/play/numbers', { stake: 1000, mode: 'oddEven', pick: 'green' }, a)).error, /Pick odd or even/);
  assert.equal((await c('/me', null, a)).balance, 52000, 'invalid bets must not cost the player anything');
  const ok = await c('/play/numbers', { stake: 1000, mode: 'digit', pick: 5 }, a);
  assert.ok(typeof ok.drawn === 'number');
});
