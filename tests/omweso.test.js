// Server-authoritative Omweso: 4x8 mancala, 64 seeds, no RNG, no hidden info.
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-omweso-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': 'test-admin-key-123456', Authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Omweso Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;
const total = b => b.reduce((a, x) => a + x, 0);

test('engine: setup, legality, relay sowing and seed conservation', () => {
  const E = require('../src/engines/omweso');
  const s0 = E.create();
  assert.equal(total(s0.b), 64, '64 seeds on the board');
  assert.equal(s0.b[8], 4, '4 seeds in each outer pit');
  assert.ok(s0.b.slice(0, 8).every(x => x === 0), 'inner rows start empty');
  assert.equal(s0.t, 1);

  // Only the mover's own pits with 2+ seeds are legal.
  const lm = E.legalMoves(s0);
  assert.ok(lm.length === 8, 'the eight outer pits of p1 can sow');
  assert.ok(lm.every(m => m.pit >= 8 && m.pit < 16 && m.dir === 'ccw'));

  // Relay: the LAST seed lands in an occupied pit, and that pit is scooped too.
  const relay = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  relay.b[0] = 2; relay.b[2] = 2; relay.b[30] = 60; // 2 + 2 + 60 = 64
  const r = E.applyMove(relay, { pit: 0 }, 1);
  assert.ok(!r.error, r.error);
  // 0 sows into 1,2 → pit 2 was occupied → its 2 seeds relay → 3,4 → empty → end.
  assert.deepEqual(r.state.b.slice(0, 8), [0, 1, 0, 1, 1, 1, 0, 0], 'the relay scooped 2+1 seeds through pit 2');
  assert.equal(total(r.state.b), 64);
  assert.equal(r.state.t, 2);
});

test('engine: inner-row capture re-sows from the capture pit; reverse capture is restricted', () => {
  const E = require('../src/engines/omweso');
  // Capture: last seed lands on occupied inner pit 2; pits 21 and 29 (its
  // column) are both occupied → all 3 seeds captured and re-sown from pit 2.
  const cap = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  cap.b[0] = 2; cap.b[2] = 3; cap.b[21] = 2; cap.b[29] = 1; cap.b[30] = 56;
  assert.equal(total(cap.b), 64);
  const r = E.applyMove(cap, { pit: 0 }, 1);
  assert.ok(!r.error, r.error);
  // Seeds land 1,2 — the last seed on occupied inner pit 2, whose column
  // (pits 21 and 29) is fully occupied → capture and re-sow from pit 2.
  assert.equal(r.state.b[21], 0, 'the opponent inner pit was captured');
  assert.equal(r.state.b[29], 0, 'the opponent outer pit was captured');
  assert.equal(r.state.b[2], 4, 'the capture pit keeps its own seeds');
  assert.deepEqual(r.state.b.slice(3, 6), [1, 1, 1], 'the 3 captured seeds were re-sown onward');
  assert.equal(total(r.state.b), 64);

  // A partial column does NOT capture: pit 29 empty → plain relay instead.
  // (applyMove mutates its state, so this one is built from scratch.)
  const noCap = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  noCap.b[0] = 2; noCap.b[2] = 3; noCap.b[21] = 2; noCap.b[29] = 0; noCap.b[30] = 57;
  const r2 = E.applyMove(noCap, { pit: 0 }, 1);
  assert.equal(r2.state.b[21], 2, 'nothing was captured');
  assert.deepEqual(r2.state.b.slice(3, 7), [1, 1, 1, 1], 'pit 2 relayed its 4 seeds instead');

  // Reverse sowing: only the four leftmost inner pits, and only to capture.
  // Clockwise from pit 0 walks the back row first: 8,9,…,15,7,6,…,2 — the
  // 14th seed lands on occupied inner pit 2 with its column occupied.
  const rev = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  rev.b[0] = 14; rev.b[2] = 1; rev.b[21] = 1; rev.b[29] = 1; rev.b[30] = 47;
  assert.equal(total(rev.b), 64);
  assert.ok(E.legalMoves(rev).some(m => m.pit === 0 && m.dir === 'cw'), 'a capture-producing reverse sow is legal');
  const rc = E.applyMove(JSON.parse(JSON.stringify(rev)), { pit: 0, dir: 'cw' }, 1);
  assert.ok(!rc.error, rc.error);
  assert.equal(rc.state.b[21], 0, 'the reverse capture took the column');

  const noRev = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  noRev.b[0] = 14; noRev.b[2] = 1; noRev.b[21] = 0; noRev.b[29] = 1; noRev.b[30] = 48;
  assert.ok(!E.legalMoves(noRev).some(m => m.dir === 'cw'), 'no capture → no reverse sow offered');
  assert.match(E.applyMove(noRev, { pit: 0, dir: 'cw' }, 1).error, /must capture/);
  const p5 = JSON.parse(JSON.stringify(rev));
  p5.b[5] = 2; p5.b[30] = 45;
  assert.match(E.applyMove(p5, { pit: 5, dir: 'cw' }, 1).error, /leftmost inner/, 'pit 5 may never reverse-sow');

  // Opponent stuck (no pit with 2+ seeds) → immediate win.
  const stuck = { engine: 'omweso', b: Array(32).fill(0), t: 1, moves: [] };
  stuck.b[0] = 3; stuck.b[15] = 45;
  for (let i = 16; i < 32; i++) stuck.b[i] = 1; // every opponent pit holds 1
  const rs = E.applyMove(stuck, { pit: 0 }, 1);
  assert.deepEqual(rs.result, { winner: 1, reason: 'stuck', captured: 0 });
});

test('engine: 500 random playouts terminate legally and conserve all 64 seeds', () => {
  const E = require('../src/engines/omweso');
  for (let g = 0; g < 500; g++) {
    let st = E.create();
    for (let i = 0; i < 600; i++) {
      const lm = E.legalMoves(st);
      if (!lm.length) break; // the side to move is stuck — opponent already won
      const r = E.applyMove(st, lm[Math.floor(Math.random() * lm.length)], st.t);
      assert.ok(!r.error, 'a legal move is never rejected');
      assert.equal(total(r.state.b), 64, 'seeds are never created or destroyed');
      if (r.result) break;
      st = r.state;
    }
  }
});

test('match pipeline: omweso plays staked in demo; the engine opens it in live mode', async t => {
  const c = await start(t, 3651, { REAL_MONEY: '0' });
  const a = await user(c, 1), b = await user(c, 2);
  const open = await c('/match/find', { game: 'omweso', stake: 1000 }, a);
  assert.equal(open.status, 'open');
  const jn = await c('/match/find', { game: 'omweso', stake: 1000 }, b);
  assert.equal(jn.status, 'playing');

  const st = await c(`/match/state?id=${open.id}`, null, a);
  assert.ok(Array.isArray(st.state.b) && st.state.b.length === 32, 'the full board is public');
  assert.equal(st.legal.length, 8, 'the server sends the legal sows');
  const mv = st.legal[0];
  const mvRes = await c('/match/move', { id: open.id, move: { pit: mv.pit, dir: 'ccw' } }, a);
  assert.ok(!mvRes.error, `the sow was accepted: ${JSON.stringify(mvRes).slice(0, 200)}`);
  const ff = await c('/match/forfeit', { id: open.id }, b);
  assert.equal(ff.winner, 1);
  assert.equal(ff.payout, 1900);
});

test('live mode: omweso is no longer paused', async t => {
  const c = await start(t, 3652, { REAL_MONEY: '1', LICENCE_NUMBER: 'TEST-LICENCE' });
  const a = await user(c, 1);
  const d = await c('/match/find', { game: 'omweso', stake: 1000 }, a);
  assert.doesNotMatch(d.error || '', /paused/i, 'the engine gate lets omweso through in live mode');
  assert.match(d.error || '', /deposit/i, 'an unfunded live account is only stopped by the deposit guard');
});
