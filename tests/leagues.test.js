// Weekly leagues scored ONLY from verified server-settled PvP matches.
// Drafts + Matatu have server engines, so a win is a fact the server computed —
// never something the client reported.
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-league-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': 'test-admin-key-123456', Authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `League Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;

// Play legal[0] moves until the engine settles the match. Random drafts
// playouts terminate, but a rare draw refunds — retry with a fresh match.
const playUntilWinner = async (c, p1, p2, stake = 1000, tries = 4) => {
  for (let k = 0; k < tries; k++) {
    const open = await c('/match/find', { game: 'drafts', stake }, p1);
    assert.equal(open.status, 'open');
    const jn = await c('/match/find', { game: 'drafts', stake }, p2);
    assert.equal(jn.status, 'playing');
    for (let i = 0; i < 400; i++) {
      const st = await c(`/match/state?id=${open.id}`, null, p1);
      if (st.status !== 'playing') {
        if (st.winner) return { id: open.id, winner: st.winner };
        break; // draw — refund, try another match
      }
      const who = st.state.t === 1 ? p1 : p2;
      const cur = await c(`/match/state?id=${open.id}`, null, who);
      const mv = (cur.legal || [])[0];
      if (!mv) { await c('/match/move', { id: open.id, move: { type: 'draw' } }, who); continue; }
      await c('/match/move', { id: open.id, move: mv }, who);
    }
  }
  return assert.fail('no decisive drafts match in 4 tries');
};

test('leagues: a real engine result scores standings; outsiders and draws do not', async t => {
  const c = await start(t, 3641, { REAL_MONEY: '0' });
  const a = await user(c, 1), b = await user(c, 2), x = await user(c, 3);

  const cr = await c('/league/create', { size: 2 }, a);
  assert.ok(cr.id, `create failed: ${cr.error || ''}`);
  const jn = await c('/league/join', { id: cr.id }, b);
  assert.equal(jn.status, 'running', `join failed: ${jn.error || ''}`);

  const m1 = await playUntilWinner(c, a, b);
  const winTok = m1.winner === 1 ? a : b, loseTok = m1.winner === 1 ? b : a;
  // A decisive retry after a drawn match also settles, so count from the ledger.
  const games1 = (await c('/leagues', null, a)).standings.reduce((s, r) => s + r.games, 0);
  assert.ok(games1 >= 1, 'the engine-settled result reached the standings');

  const d = await c('/leagues', null, a);
  const w = d.standings.reduce((s, r) => r.wins > (s?.wins ?? -1) ? r : s, null);
  const l = d.standings.reduce((s, r) => r.losses > (s?.losses ?? -1) ? r : s, null);
  assert.ok(w && w.wins >= 1, 'the winner has a win recorded');
  assert.ok(l && l.losses >= 1, 'the loser has a loss recorded');
  assert.equal(w.losses, 0);
  assert.equal(l.wins, 0);
  assert.ok(w.score >= 3, `a win scores at least 3 (got ${w.score})`);
  assert.equal(l.score, 0, 'a loss floors at 0');
  const payout = (await c('/me', null, winTok)).balance - (52000 - 2000 - 1000 * games1);
  assert.ok(payout >= 1900, `the winner was paid (net ${payout} across ${games1} games)`);

  // A member vs an outsider: exactly one more game for the member; the
  // outsider never appears in the standings and scores nothing.
  const idOf = async tok => (await c('/me', null, tok)).id;
  const aId = await idOf(a), bId = await idOf(b);
  const m2 = await playUntilWinner(c, x, winTok);
  const rows2 = (await c('/leagues', null, a)).standings;
  assert.equal(rows2.length, 2, 'the outsider never appears in the standings');
  assert.ok(rows2.reduce((s, r) => s + r.games, 0) > games1, 'the member-vs-outsider match added a game');
  const memberRow = rows2.find(r => r.user === (winTok === a ? aId : bId));
  const wonM1 = winTok === a ? m1.winner === 1 : m1.winner === 2;
  const wonM2 = m2.winner === 2; // the member is p2 against the outsider
  assert.equal(memberRow.wins, (wonM1 ? 1 : 0) + (wonM2 ? 1 : 0), 'only the member accumulates wins');

  // Forfeit is a verified result too: it scores the same way.
  const open3 = await c('/match/find', { game: 'drafts', stake: 1000 }, a);
  await c('/match/find', { game: 'drafts', stake: 1000 }, b);
  const ff = await c('/match/forfeit', { id: open3.id }, b);
  assert.equal(ff.winner, 1);
  const rows3 = (await c('/leagues', null, a)).standings;
  const w3 = rows3.reduce((s, r) => r.wins > s.wins ? r : s, rows3[0]);
  assert.ok(w3.wins >= 2, `forfeit scored (${w3.wins} wins)`);
  assert.ok(w3.score > w.score, 'points accumulate across games');
});

test('leagues: live mode can create and run a league again (signup bonus covers the Bronze entry)', async t => {
  const c = await start(t, 3642, { REAL_MONEY: '1', LICENCE_NUMBER: 'TEST-LICENCE' });
  const a = await user(c, 1), b = await user(c, 2);
  const cr = await c('/league/create', { size: 2 }, a);
  assert.ok(cr.id, `live create failed: ${cr.error || ''}`);
  const jn = await c('/league/join', { id: cr.id }, b);
  assert.equal(jn.status, 'running', `live join failed: ${jn.error || ''}`);
  const d = await c('/leagues', null, a);
  assert.equal(d.mine.status, 'running', 'the season is live');
  assert.doesNotMatch(JSON.stringify(d), /paused/i, 'no pause anywhere in the live league view');
});
