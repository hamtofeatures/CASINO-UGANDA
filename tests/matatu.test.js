// Server-authoritative Matatu: docs/MATATU-1v1-DESIGN.md Phase 1.
// Hidden information stays on the server — clients only ever see their own hand.
const test = require('node:test'), assert = require('node:assert'), { spawn } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');

async function start(t, port, env) {
  const s = spawn(process.execPath, ['--experimental-sqlite', 'src/server.js'],
    { env: { ...process.env, PORT: port, ADMIN_KEY: 'test-admin-key-123456', DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'ua-matatu-')), ...env } });
  t.after(() => s.kill());
  for (let i = 0; i < 50; i++) {
    try { await fetch(`http://localhost:${port}/`); break; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  return async (url, body, token) => (await fetch(`http://localhost:${port}${url}`, { method: body ? 'POST' : 'GET',
    headers: { 'x-admin-key': 'test-admin-key-123456', Authorization: `Bearer ${token}`, 'x-forwarded-proto': 'https' }, body: body && JSON.stringify(body) })).json();
}
const user = async (c, n) => (await c('/register', { name: `Matatu Player ${n}`, password: 'password1', dob: '1990-01-01' })).token;

test('engine: deck, deal, no-penalty starter, wild A, stacking, bonus 7 and win', () => {
  const E = require('../src/engines/matatu');
  assert.equal(E.SUITS.length * E.RANKS.length, 44, '4 suits × 11 ranks = 44 cards');
  assert.ok(E.RANKS.includes('6') && E.RANKS.includes('J') && E.RANKS.includes('Q'), 'the 44-card deck keeps 6, J and Q');
  assert.ok(!E.RANKS.includes('4') && !E.RANKS.includes('10'));

  const s0 = E.create();
  assert.equal(s0.hands[0].length, 5);
  assert.equal(s0.hands[1].length, 5);
  assert.equal(s0.discard.length, 1);
  assert.ok(!['2', '3'].includes(s0.discard[0].r), 'the starter is never a penalty card');
  assert.equal(s0.t, 1);

  // Wild A: legal with a wild flag, and the mover names the suit in the intent.
  const wild = { engine: 'matatu', deck: [], hands: [[{ r: 'A', s: '♠' }, { r: '5', s: '♥' }], []], discard: [{ r: 'K', s: '♦' }], suit: '♦', penalty: 0, t: 1, moves: [] };
  const lm = E.legalMoves(wild);
  assert.deepEqual(lm, [{ idx: 0, wild: true }], 'only the A matches a K♦ — as a wild');
  const played = E.applyMove({ ...wild, hands: [wild.hands[0].slice(), []] }, { type: 'play', idx: 0, suit: '♣' }, 1);
  assert.equal(played.state.suit, '♣', 'the named suit becomes active');
  assert.equal(played.state.t, 2);

  // Open suit (wild starter): every card is playable.
  const open = { ...wild, suit: '' };
  assert.equal(E.legalMoves(open).length, 2);

  // 2/3 stacking: under a penalty only 2s and 3s are legal, and they add up.
  const filler = r => ({ r, s: '♣' });
  const pen = { engine: 'matatu', deck: [filler('5'), filler('6'), filler('8'), filler('9'), filler('J'), filler('Q')], hands: [[{ r: '2', s: '♠' }, { r: 'K', s: '♠' }, { r: '3', s: '♥' }], []], discard: [{ r: '2', s: '♦' }], suit: '♦', penalty: 2, t: 1, moves: [] };
  assert.deepEqual(E.legalMoves(pen).map(m => m.idx), [0, 2], 'only penalty cards answer a +2');
  const stacked = E.applyMove(pen, { type: 'play', idx: 2 }, 1);
  assert.equal(stacked.state.penalty, 5, 'a 3 on a +2 stacks to +5');
  const drawn = E.applyMove(stacked.state, { type: 'draw' }, 2);
  assert.equal(drawn.state.penalty, 0, 'the full penalty is taken at once');
  assert.equal(drawn.state.hands[1].length, 5);
  assert.equal(drawn.state.t, 1, 'drawing ends the turn');

  // A plain draw takes one card and ends the turn.
  const plain = { engine: 'matatu', deck: [{ r: '5', s: '♠' }], hands: [[{ r: 'K', s: '♠' }], []], discard: [{ r: '9', s: '♥' }], suit: '♥', penalty: 0, t: 1, moves: [] };
  const d1 = E.applyMove(plain, { type: 'draw' }, 1);
  assert.equal(d1.state.hands[0].length, 2);
  assert.equal(d1.state.t, 2);

  // 7 = bonus: the same player plays again.
  const seven = { engine: 'matatu', deck: [], hands: [[{ r: '7', s: '♠' }, { r: 'K', s: '♠' }], []], discard: [{ r: '9', s: '♠' }], suit: '♠', penalty: 0, t: 1, moves: [] };
  const bonus = E.applyMove(seven, { type: 'play', idx: 0 }, 1);
  assert.equal(bonus.state.t, 1, 'the 7 keeps the turn');

  // The last card wins.
  const last = { engine: 'matatu', deck: [], hands: [[{ r: 'K', s: '♠' }], [{ r: '5', s: '♥' }]], discard: [{ r: '9', s: '♠' }], suit: '♠', penalty: 0, t: 1, moves: [] };
  assert.deepEqual(E.applyMove(last, { type: 'play', idx: 0 }, 1).result, { winner: 1 });

  // Out-of-turn and junk moves are rejected.
  const fresh = () => ({ engine: 'matatu', deck: [{ r: '5', s: '♠' }], hands: [[{ r: 'K', s: '♠' }], []], discard: [{ r: '9', s: '♥' }], suit: '♥', penalty: 0, t: 1, moves: [] });
  assert.equal(E.applyMove(fresh(), { type: 'draw' }, 2).error, 'Not your turn');
  assert.equal(E.applyMove(fresh(), { type: 'play', idx: 9 }, 1).error, 'No such card');
  assert.equal(E.applyMove(fresh(), { nonsense: 1 }, 1).error !== undefined, true);
});

test('engine: reshuffle rebuilds from the full discard pile and random playouts terminate', () => {
  const E = require('../src/engines/matatu');
  // Deck of one, discard of many: a draw must reshuffle (top card stays out).
  const st = { engine: 'matatu', deck: [], hands: [[{ r: 'K', s: '♠' }], []], discard: [{ r: '9', s: '♠' }, { r: '5', s: '♥' }, { r: 'Q', s: '♦' }], suit: '♠', penalty: 0, t: 1, moves: [] };
  const r = E.applyMove(st, { type: 'draw' }, 1);
  assert.equal(r.state.hands[0].length, 2, 'the drawn card came from the reshuffled pile');
  assert.equal(r.state.deck.length, 1, 'one card remains after the draw');
  assert.equal(r.state.discard.length, 1, 'only the top card stays on the pile');
  assert.equal(r.state.discard[0].r, 'Q', 'the top card is preserved through the reshuffle');

  for (let g = 0; g < 40; g++) {
    let s = E.create(), done = null, plies = 0;
    while (!done && plies++ < 500) {
      const lm = E.legalMoves(s);
      let rr;
      if (!lm.length) { // no penalty answer → drawing is the only move
        rr = E.applyMove(s, { type: 'draw' }, s.t);
        assert.ok(!rr.error, 'a draw is always available');
      } else {
        const mv = lm[Math.floor(Math.random() * lm.length)];
        const move = mv.wild && !s.suit ? { type: 'play', idx: mv.idx, suit: E.SUITS[Math.floor(Math.random() * 4)] } : { type: 'play', idx: mv.idx };
        rr = E.applyMove(s, move, s.t);
        assert.ok(!rr.error, 'a legal move must never be rejected');
      }
      s = rr.state;
      if (rr.result) done = rr.result;
    }
    assert.ok(done, 'every random matatu game must reach a winner');
    assert.ok(done.winner === 1 || done.winner === 2);
  }
});

test('view: a player never sees the deck or the opponent hand', () => {
  const E = require('../src/engines/matatu');
  const s = E.create();
  const v1 = E.view(s, 1), v2 = E.view(s, 2);
  assert.equal(v1.hand.length, 5);
  assert.equal(v1.oppCount, 5);
  assert.equal(v2.oppCount, 5);
  assert.ok(!('deck' in v1) && !('hands' in v1) && !('discard' in v1), 'the view leaks no server-only structures');
  assert.deepEqual(v1.top, s.discard[s.discard.length - 1]);
  assert.notDeepEqual(v1.hand, v2.hand);
});

test('match flow: hidden views, server legality, settlement and idempotent forfeit', async t => {
  const c = await start(t, 3634, { REAL_MONEY: '0' });
  const a = await user(c, 1), b = await user(c, 2);

  const open = await c('/match/find', { game: 'matatu', stake: 1000 }, a);
  assert.equal(open.status, 'open');
  const join = await c('/match/find', { game: 'matatu', stake: 1000 }, b);
  assert.equal(join.status, 'playing');

  const stateA = await c(`/match/state?id=${open.id}`, null, a);
  assert.equal(stateA.youAre, 1);
  assert.equal(stateA.state.hand.length, 5);
  assert.equal(stateA.state.oppCount, 5);
  assert.ok(!('deck' in stateA.state), 'the HTTP view never carries the deck');
  assert.ok(Array.isArray(stateA.legal), 'the turn player receives the server-computed legal list (plays, or empty when only a draw is legal)');
  assert.deepEqual((await c(`/match/state?id=${open.id}`, null, b)).legal, [], 'the waiting player receives none');
  assert.match((await c('/match/move', { id: open.id, move: { type: 'draw' } }, b)).error, /Not your turn/, 'the waiting player cannot act');

  const first = stateA.legal[0];
  const move = first
    ? (first.wild && !stateA.state.suit ? { type: 'play', idx: first.idx, suit: '♠' } : { type: 'play', idx: first.idx })
    : { type: 'draw' };
  assert.equal((await c('/match/move', { id: open.id, move }, a)).ok, true);

  // A bonus 7 keeps A's turn: play out any bonus streak before handing over.
  let aWon = false;
  for (let i = 0; i < 6; i++) {
    const st = await c(`/match/state?id=${open.id}`, null, a);
    if (st.status !== 'playing') { aWon = st.winner === 1; break; }
    if (st.state.t !== 1) break;
    const lm = st.legal[0];
    const mv = lm ? (lm.wild && !st.state.suit ? { type: 'play', idx: lm.idx, suit: '♠' } : { type: 'play', idx: lm.idx }) : { type: 'draw' };
    await c('/match/move', { id: open.id, move: mv }, a);
  }

  if (aWon) {
    // A rare bonus-streak win still settles through the same idempotent path.
    assert.equal((await c('/me', null, a)).balance, 52000 - 1000 + 1900);
    assert.equal((await c('/me', null, b)).balance, 52000 - 1000);
    return;
  }

  // B draws one, then a junk intent from A is rejected by the engine.
  const bState = await c(`/match/state?id=${open.id}`, null, b);
  assert.equal(bState.state.t, 2, 'it is B\'s turn after A\'s bonus streak ends');
  assert.equal((await c('/match/move', { id: open.id, move: { type: 'draw' } }, b)).ok, true);
  assert.match((await c('/match/move', { id: open.id, move: { type: 'play', idx: 99 } }, a)).error, /No such card|Illegal/);

  // Forfeit pays the pot minus the charge; a second forfeit must not pay again.
  const ff = await c('/match/forfeit', { id: open.id }, a);
  assert.equal(ff.winner, 2, 'the forfeiter loses, the opponent takes the pot');
  assert.equal(ff.payout, 1900);
  assert.equal((await c('/match/forfeit', { id: open.id }, a)).payout, null, 'settlement is idempotent');
  assert.equal((await c('/me', null, b)).balance, 52000 - 1000 + 1900);
  assert.equal((await c('/me', null, a)).balance, 52000 - 1000);
});

test('live mode: matatu matches are open, non-engine games stay paused', async t => {
  const c = await start(t, 3635, { REAL_MONEY: '1', LICENCE_NUMBER: 'T' });
  const a = await user(c, 1);
  const paused = await c('/match/find', { game: 'ludo', stake: 1000 }, a);
  assert.match(paused.error, /paused until their server-side rules engine is live/);
  const matatu = await c('/match/find', { game: 'matatu', stake: 1000 }, a);
  assert.ok(!/paused/.test(matatu.error || ''), 'matatu must pass the engine gate');
  assert.match(matatu.error, /deposit/, '…and then hit the real-money deposit guard instead');
});
