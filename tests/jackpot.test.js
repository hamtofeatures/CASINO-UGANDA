// GREENROOM Daily Jackpot: one pot fed by every house game; one draw per
// player per day; winner takes pot ÷ 3 behind the operator's ×3 lock.
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-jp-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token, admin) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, ...(admin ? { 'x-admin-key': 'test-admin-key-123456' } : {}), 'x-forwarded-proto': 'https' }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Jackpot Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;
const dice = async (c, tok, stake = 1000) => c('/play/dice', { target: 50, dir: 'under', stake }, tok);

test('jackpot: house seed, cut of every bet, pot÷3 prize and the ×3 locks', async t => {
  const c = await start(t, 3661, {
    REAL_MONEY: '0',
    JACKPOT_ONE_IN: '1', // every daily draw hits — makes the gates testable
    JACKPOT_SEED_UGX: '600', JACKPOT_MIN_PRIZE_UGX: '100', JACKPOT_CUT_PCT: '5',
  });
  const a = await user(c, 1);

  let j = await c('/jackpot', null, a);
  assert.equal(j.pot, 600, 'the house seed opens the pot');
  assert.equal(j.prize, 200, 'the pay to be won is pot ÷ 3');
  assert.equal(j.locked, false, '600 ≥ 3 × 100 — the first win is allowed');
  assert.equal(j.rolledToday, false);

  // First staked bet: the cut lands first (600 + 50), then the daily draw
  // hits and pays pot ÷ 3 = 100016… here floor(650/3) = 216.
  const r1 = await dice(c, a);
  assert.equal(r1.jackpot, 216, 'the winner takes pot ÷ 3');
  j = await c('/jackpot', null, a);
  assert.equal(j.pot, 650 - 216, 'the pot keeps the other two thirds');
  assert.equal(j.lastPayout, 216);
  assert.equal(j.rolledToday, true, 'one draw per player per day');
  assert.equal(j.wonToday, 216);
  assert.equal(j.locked, true, '×3 lock: the pot must regrow to 3 × 216');

  // The same player's second bet the same day: cut only, no second draw.
  const r2 = await dice(c, a);
  assert.equal(r2.jackpot, undefined, 'a player cannot win twice in a day');
  const potAfterCut = (await c('/jackpot', null, a)).pot;
  assert.equal(potAfterCut, 650 - 216 + 50, 'the cut of every bet still feeds the pot');

  // Other players draw daily too, but the ×3 lock blocks them until the pot
  // regrows to 3 × the last payout (the cut of each blocked bet counts).
  let sawLockedDraw = false, winner = null;
  for (let n = 2; n <= 9 && !winner; n++) {
    const tok = await user(c, n);
    const r = await dice(c, tok);
    const j = await c('/jackpot', null, tok);
    if (r.jackpot !== undefined) winner = { r, j };
    else { sawLockedDraw = true; assert.equal(j.locked, true, 'no win while the pot is below 3 × the last payout'); }
  }
  assert.ok(sawLockedDraw, 'the ×3 lock blocked draws while the pot regrew');
  assert.ok(winner, 'the pot regrew past 3 × the last payout and paid the next winner');
  assert.equal(winner.r.jackpot, 228, 'the regrown pot pays pot ÷ 3: (434 + 5×50) ÷ 3');
  assert.equal(winner.j.locked, true, 'the ×3 lock engages again after the payout');
});

test('jackpot: the first-win gate keeps the pot below 3 × the minimum prize dormant', async t => {
  const c = await start(t, 3662, {
    REAL_MONEY: '0',
    JACKPOT_ONE_IN: '1',
    JACKPOT_SEED_UGX: '200', JACKPOT_MIN_PRIZE_UGX: '1000', JACKPOT_CUT_PCT: '5',
  });
  const a = await user(c, 1);
  const j0 = await c('/jackpot', null, a);
  assert.equal(j0.locked, true, '200 < 3 × 1000 — the pay to be won is not covered yet');
  const r = await dice(c, a);
  assert.equal(r.jackpot, undefined, 'early players can never win until the pot is 3× the prize');
  const j1 = await c('/jackpot', null, a);
  assert.equal(j1.pot, 250, 'the draw was consumed but the pot only grew by the cut');
  assert.equal(j1.lastPayout, 0, 'nothing was paid out');
});

test('jackpot: admin overview and the default 1-in-10,000 chance', async t => {
  const c = await start(t, 3663, { REAL_MONEY: '0' });
  const a = await user(c, 1);
  await dice(c, a);
  const j = await c('/jackpot', null, a);
  assert.equal(j.chanceOneIn, 10000, 'the published daily chance is 0.01% (1-in-10,000)');
  assert.equal(j.cutPct, 5);
  assert.equal(j.rolledToday, true, 'the day\'s single draw was taken on the first staked bet');
  const admin = await c('/admin/games', null, null, true);
  assert.ok(admin.jackpot && typeof admin.jackpot.pot === 'number', 'the admin game overview carries the jackpot state');
});
