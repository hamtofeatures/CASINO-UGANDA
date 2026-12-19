// Server-authoritative drafts: the engine decides, the ledger settles.
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-drafts-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': 'test-admin-key-123456', Authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Drafts Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;

test('engine: forced captures, chain lock, crowning, win and draw', t => {
  const E = require('../src/engines/drafts');
  const s0 = E.create();
  assert.equal(s0.b.filter(x => x).length, 24);
  assert.equal(s0.t, 1);
  assert.ok(E.legalMoves(s0).every(m => Math.floor(m.from / 8) >= 5), 'red men only start on the bottom three rows');

  // A capture exists → only captures are legal.
  let st = { b: Array(64).fill(''), t: 1, quiet: 0, mid: null };
  st.b[42] = 'r'; st.b[33] = 'b';
  const lm = E.legalMoves(st);
  assert.equal(lm.length, 1);
  assert.equal(lm[0].to, 24, 'the jump over 33 to 24 is the only legal move');

  // A slide is rejected while a capture is available.
  st.b[52] = 'r';
  assert.equal(E.applyMove({ ...st, b: st.b.slice() }, { from: 52, to: 45 }, 1).error, 'Illegal move');

  // The jump lands, the captured piece is gone, the turn flips.
  const r2 = E.applyMove({ ...st, b: st.b.slice() }, { from: 42, to: 24 }, 1);
  assert.equal(r2.state.b[33], '');
  assert.equal(r2.state.b[24], 'r');
  assert.equal(r2.state.t, 2);

  // A second enemy in range locks the mover into the chain.
  st.b[42] = 'r'; st.b[33] = 'b'; st.b[17] = 'b';
  const r3 = E.applyMove({ ...st, b: st.b.slice() }, { from: 42, to: 24 }, 1);
  assert.equal(r3.state.mid, 24);
  assert.equal(r3.state.t, 1, 'the chain keeps the turn');
  const r3b = E.applyMove(r3.state, { from: 24, to: 10 }, 1);
  assert.equal(r3b.state.b[33], '');
  assert.equal(r3b.state.b[17], '');
  assert.equal(r3b.state.t, 2, 'the chain releases the turn');

  // Reaching the far row crowns; a king moves in all four directions.
  st = { b: Array(64).fill(''), t: 1, quiet: 0, mid: null }; st.b[10] = 'r';
  assert.equal(E.applyMove(st, { from: 10, to: 1 }, 1).state.b[1], 'R');
  st = { b: Array(64).fill(''), t: 2, quiet: 0, mid: null }; st.b[19] = 'B';
  assert.equal(E.legalMoves(st).length, 4);

  // A side with no legal moves loses.
  st = { b: Array(64).fill(''), t: 2, quiet: 0, mid: null }; st.b[1] = 'b';
  assert.deepEqual(E.applyMove(st, { from: 1, to: 10 }, 2).result, { winner: 2 });

  // 80 quiet plies draw.
  let d = { b: Array(64).fill(''), t: 1, quiet: 78, mid: null }; d.b[0] = 'R'; d.b[63] = 'B';
  const dr1 = E.applyMove(d, { from: 0, to: 9 }, 1);
  assert.ok(!dr1.result && dr1.state.quiet === 79);
  const dr2 = E.applyMove(dr1.state, { from: 63, to: 54 }, 2);
  assert.deepEqual(dr2.result, { winner: 0 });
});

test('engine: random playouts always terminate legally', () => {
  const E = require('../src/engines/drafts');
  for (let g = 0; g < 40; g++) {
    let st = E.create(), plies = 0;
    while (plies++ < 400) {
      const lm = E.legalMoves(st);
      if (!lm.length) break;
      const mv = lm[Math.floor(Math.random() * lm.length)];
      const r = E.applyMove(st, mv, st.t);
      assert.ok(!r.error, 'a legal move must never be rejected');
      st = r.state;
      if (r.result) break;
    }
    assert.ok(plies <= 400, 'the quiet-move draw rule must end even king-shuffle games');
  }
});

test('match flow: create, join, moves, illegal-move rejection and idempotent forfeit settlement', async t => {
  const c = await start(t, 3631, { REAL_MONEY: '0' });
  const a = await user(c, 1), b = await user(c, 2);

  const open = await c('/match/find', { game: 'drafts', stake: 1000 }, a);
  assert.equal(open.status, 'open');
  const join = await c('/match/find', { game: 'drafts', stake: 1000 }, b);
  assert.equal(join.status, 'playing');
  assert.equal(join.id, open.id);

  const stateA = await c(`/match/state?id=${open.id}`, null, a);
  assert.equal(stateA.youAre, 1);
  assert.equal(stateA.turn, 1);
  assert.ok(stateA.legal.length > 0, 'the server sends the legal moves');

  const first = stateA.legal[0];
  assert.equal((await c('/match/move', { id: open.id, move: { from: first.from, to: first.to } }, a)).ok, true);
  assert.match((await c('/match/move', { id: open.id, move: { from: first.from, to: first.to } }, a)).error, /Not your turn/);

  const stateB = await c(`/match/state?id=${open.id}`, null, b);
  assert.equal(stateB.youAre, 2);
  assert.equal(stateB.turn, 2);
  const replay = stateB.state.moves.length && stateB.state.moves[stateB.state.moves.length - 1];
  assert.equal(replay.move.from, first.from, 'the move log is the replay source of truth');

  assert.match((await c('/match/move', { id: open.id, move: { from: 63, to: 0 } }, b)).error, /Illegal move/);

  // Forfeit pays the pot minus the charge; a second forfeit must not pay again.
  const ff = await c('/match/forfeit', { id: open.id }, b);
  assert.equal(ff.winner, 1, 'the forfeiter loses, the opponent takes the pot');
  assert.equal(ff.payout, 1900); // 2000 pot − 10% of the 1000 profit
  const ff2 = await c('/match/forfeit', { id: open.id }, b);
  assert.equal(ff2.payout, null, 'settlement is idempotent');
  assert.equal((await c('/me', null, a)).balance, 52000 - 1000 + 1900);
  assert.equal((await c('/me', null, b)).balance, 52000 - 1000);
});

test('turn clock: an idle mover loses; a move-less match refunds both', async t => {
  const c = await start(t, 3632, { REAL_MONEY: '0', TURN_MS: '400' });
  const a = await user(c, 1), b = await user(c, 2), x = await user(c, 3), y = await user(c, 4);

  // Match 1: both play a move, then a stalls → the mover's opponent wins.
  const m1 = await c('/match/find', { game: 'drafts', stake: 1000 }, a);
  await c('/match/find', { game: 'drafts', stake: 1000 }, b);
  const st1 = await c(`/match/state?id=${m1.id}`, null, a);
  await c('/match/move', { id: m1.id, move: st1.legal[0] }, a);
  await new Promise(r => setTimeout(r, 600));
  await c('/admin/sweep', {});
  const s1 = await c(`/match/state?id=${m1.id}`, null, a);
  assert.equal(s1.status, 'settled');
  assert.equal(s1.winner, 1, 'after p1 moves, p2 is on the clock — a lapse hands p1 the win');
  assert.equal((await c('/me', null, a)).balance, 52000 - 1000 + 1900);
  assert.equal((await c('/me', null, b)).balance, 52000 - 1000);

  // Match 2: nobody ever moves → both stakes refunded.
  const m2 = await c('/match/find', { game: 'drafts', stake: 1000 }, x);
  await c('/match/find', { game: 'drafts', stake: 1000 }, y);
  await new Promise(r => setTimeout(r, 600));
  await c('/admin/sweep', {});
  const s2 = await c(`/match/state?id=${m2.id}`, null, x);
  assert.equal(s2.status, 'settled');
  assert.equal(s2.winner, null, 'no-move matches refund instead of awarding the joiner');
  assert.equal((await c('/me', null, x)).balance, 52000);
  assert.equal((await c('/me', null, y)).balance, 52000);
});

test('live mode: drafts matches are open, non-engine games stay paused', async t => {
  const c = await start(t, 3633, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' });
  const a = await user(c, 1);
  const paused = await c('/match/find', { game: 'ludo', stake: 1000 }, a);
  assert.match(paused.error, /paused until their server-side rules engine is live/);
  const drafts = await c('/match/find', { game: 'drafts', stake: 1000 }, a);
  assert.ok(!/paused/.test(drafts.error || ''), 'drafts must pass the engine gate');
  assert.match(drafts.error, /deposit/, '…and then hit the real-money deposit guard instead');
});
