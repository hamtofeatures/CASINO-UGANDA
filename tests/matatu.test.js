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
  assert.deepEqual(E.applyMove(last, { type: 'play', idx: 0 }, 1).result, { winner: 1, reason: 'out' });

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

test('classic52: deck, cut base card, 2-counter, A♠ block, 8/J skip and the cut', () => {
  const E = require('../src/engines/matatu');
  const s0 = E.create('classic52');
  assert.equal(s0.hands[0].length, 7);
  assert.equal(s0.hands[1].length, 7);
  assert.ok(s0.cut, 'a base card is set aside');
  assert.ok(!['7', '2', 'A'].includes(s0.cut.r), 'the base card is never 7, 2 or A');
  assert.equal(s0.cutSuit, s0.cut.s);
  assert.equal(s0.deck.length + 14 + 1 + 1, 52, '52 cards accounted for');
  assert.ok(!['2', '7'].includes(s0.discard[0].r), 'the starter is never an attack or an instant cut');

  // A 2 attack: only a 2 (counter) or A♠ (block) answers it.
  const mk = (h0, h1, over = {}) => ({
    engine: 'matatu', variant: 'classic52', deck: [], hands: [h0, h1],
    discard: [{ r: '9', s: '♦' }], cut: { r: 'K', s: '♠' }, cutSuit: '♠',
    suit: '♦', penalty: 0, t: 1, moves: [], ...over,
  });
  const pen = mk([{ r: '2', s: '♦' }, { r: 'A', s: '♠' }, { r: '5', s: '♥' }], [{ r: '2', s: '♣' }]);
  const attacked = E.applyMove(pen, { type: 'play', idx: 0 }, 1);
  assert.equal(attacked.state.penalty, 2);
  const counted = E.applyMove(attacked.state, { type: 'play', idx: 0 }, 2);
  assert.equal(counted.state.penalty, 4, 'a 2 counters a 2 and stacks');
  assert.deepEqual(E.legalMoves(counted.state).map(m => m.idx), [0], 'only A♠ answers now — no second 2 in hand');
  const blocked = E.applyMove(counted.state, { type: 'play', idx: 0 }, 1);
  assert.equal(blocked.state.penalty, 0, 'A♠ cancels the penalty');
  assert.equal(blocked.state.suit, '', 'after a block the opponent follows with any card');
  assert.equal(E.legalMoves({ ...blocked.state, t: 1 }).length, 1, 'any card is legal on an open suit');

  // 8 and J skip the opponent in 2-player: the mover plays again.
  const skip = mk([{ r: '8', s: '♥' }, { r: 'J', s: '♥' }], [], { discard: [{ r: 'K', s: '♥' }], suit: '♥' });
  const s8 = E.applyMove(skip, { type: 'play', idx: 0 }, 1);
  assert.equal(s8.state.t, 1, 'the 8 keeps the turn');
  const sJ = E.applyMove(s8.state, { type: 'play', idx: 0 }, 1);
  assert.equal(sJ.state.t, 1, 'the J keeps the turn too');
  assert.deepEqual(sJ.result, { winner: 1, reason: 'out' });

  // The cut: 7 of the cut suit ends the round, lowest total wins, cutter takes ties.
  const cutLow = mk([{ r: '7', s: '♠' }, { r: '3', s: '♥' }], [{ r: 'K', s: '♣' }, { r: 'Q', s: '♦' }]);
  const cutOk = E.legalMoves(cutLow).find(m => m.cut);
  assert.ok(cutOk, 'the 7 of the cut suit offers a cut');
  const cutRes = E.applyMove(cutLow, { type: 'cut', idx: cutOk.idx }, 1);
  assert.deepEqual(cutRes.result, { winner: 1, reason: 'cut', mine: 3, theirs: 25 });
  // Tie: the cutter wins.
  const cutTie = mk([{ r: '7', s: '♠' }, { r: '5', s: '♥' }], [{ r: '3', s: '♣' }, { r: '2', s: '♦' }]);
  const tieOk = E.legalMoves(cutTie).find(m => m.cut);
  assert.equal(E.applyMove(cutTie, { type: 'cut', idx: tieOk.idx }, 1).result.winner, 1);
  // A 7 of the cut suit with no legal normal match is cut-only.
  const cutOnly = mk([{ r: '7', s: '♠' }, { r: '2', s: '♥' }], [{ r: 'K', s: '♣' }], { discard: [{ r: 'J', s: '♦' }], suit: '♦' });
  const only = E.legalMoves(cutOnly).find(m => m.idx === 0);
  assert.ok(only.cut && only.wild === false, 'the 7 offers a cut');
  assert.equal(E.applyMove(cutOnly, { type: 'play', idx: 0 }, 1).error, 'That 7 is only playable as a cut');
  // Under a penalty the cut is not available.
  const cutPen = mk([{ r: '7', s: '♠' }], [{ r: 'K', s: '♣' }], { penalty: 2 });
  assert.ok(!E.legalMoves(cutPen).some(m => m.cut), 'no cutting while facing a 2');
  assert.deepEqual(E.legalMoves(cutPen), [], 'and nothing else answers — drawing is the only move');
});

test('joker54: 54 cards, 3/Joker bombs stack, opposite Joker counters, point-limited cut', () => {
  const E = require('../src/engines/matatu');
  const s0 = E.create('joker54');
  assert.equal(s0.deck.length + 14 + 1 + 1, 54, '54 cards accounted for');
  assert.ok(!['7', '2', '3', 'A'].includes(s0.cut.r) && s0.cut.r !== 'Joker', 'the base card is never an attack, 7 or ace');
  assert.equal(E.cardPoints({ r: '3', s: '♦' }, 'joker54'), 30);
  assert.equal(E.cardPoints({ r: 'Joker', s: 'red' }, 'joker54'), 50);
  assert.equal(E.cardPoints({ r: 'A', s: '♠' }, 'joker54'), 60);
  assert.equal(E.cardPoints({ r: 'A', s: '♥' }, 'joker54'), 15);

  const mk = (h0, h1, over = {}) => ({
    engine: 'matatu', variant: 'joker54', deck: [], hands: [h0, h1],
    discard: [{ r: '9', s: '♦' }], cut: { r: 'K', s: '♠' }, cutSuit: '♠',
    suit: '♦', penalty: 0, t: 1, moves: [], ...over,
  });
  // Attacks stack: 2 + 3 + Joker = 10, and any attack answers a pending penalty.
  const orig = [{ r: '2', s: '♣' }, { r: '3', s: '♣' }, { r: 'Joker', s: 'red' }, { r: 'Joker', s: 'black' }, { r: 'A', s: '♠' }];
  const bombs = mk(orig.map(c => ({ ...c })), [], { discard: [{ r: '9', s: '♣' }], suit: '♣' });
  let st = bombs;
  for (let i = 0; i < 3; i++) {
    const r = E.applyMove(st, { type: 'play', idx: 0 }, 1);
    assert.ok(!r.error, 'attack cards play cleanly');
    assert.equal(r.state.penalty, [2, 5, 10][i], `the bomb stacks to ${[2, 5, 10][i]}`);
    assert.equal(r.state.t, 2);
    st = { ...r.state, t: 1, hands: [orig.slice(i + 1).map(c => ({ ...c })), []] };
  }
  // The opposite Joker counters: it is legal under a Joker penalty.
  const jpen = mk([{ r: 'Joker', s: 'red' }], [{ r: 'Joker', s: 'black' }], { penalty: 5 });
  assert.ok(E.legalMoves(jpen).some(m => m.idx === 0), 'the black Joker answers a red-Joker penalty');
  const bounced = E.applyMove(jpen, { type: 'play', idx: 0 }, 1);
  assert.equal(bounced.state.penalty, 10, 'the counter stacks the bomb back on');
  assert.equal(bounced.state.t, 2, '…and the original attacker is on the clock');

  // Cut limit: the 7 of the cut suit only cuts with ≤20 hand points excluding it.
  const heavy = mk([{ r: '7', s: '♠' }, { r: 'A', s: '♠' }, { r: 'K', s: '♥' }], []);
  assert.ok(!E.legalMoves(heavy).some(m => m.cut), '60 + 13 points is far over the cut limit');
  const light = mk([{ r: '7', s: '♠' }, { r: '5', s: '♥' }, { r: '4', s: '♦' }], [{ r: 'K', s: '♣' }, { r: 'K', s: '♦' }]);
  const lightCut = E.legalMoves(light).find(m => m.cut);
  assert.ok(lightCut, '9 points under the 20 limit cuts');
  const res = E.applyMove(light, { type: 'cut', idx: lightCut.idx }, 1);
  assert.deepEqual(res.result, { winner: 1, reason: 'cut', mine: 9, theirs: 26 });
});

test('variants through the match pipeline: variant-aware matchmaking and hidden views', async t => {
  const c = await start(t, 3636, { REAL_MONEY: '0' });
  const a = await user(c, 1), b = await user(c, 2), x = await user(c, 3), y = await user(c, 4);

  const open = await c('/match/find', { game: 'matatu', stake: 1000, variant: 'classic52' }, a);
  assert.equal(open.status, 'open');
  // A draft-seeker must not be paired into the classic match.
  const other = await c('/match/find', { game: 'matatu', stake: 1000 }, x);
  assert.equal(other.status, 'open', 'a different variant opens its own match');
  const join = await c('/match/find', { game: 'matatu', stake: 1000, variant: 'classic52' }, b);
  assert.equal(join.status, 'playing');
  assert.equal(join.id, open.id);

  const stA = await c(`/match/state?id=${open.id}`, null, a);
  assert.equal(stA.state.variant, 'classic52');
  assert.equal(stA.state.hand.length, 7);
  assert.ok(stA.state.cutSuit, 'the view carries the cut suit');
  assert.equal(typeof stA.state.points, 'number');
  assert.ok(stA.state.cut && stA.state.cut.r && stA.state.cut.s, 'the public face-up cutter card is in the view');
  assert.equal(stA.state.cutSuit, stA.state.cut.s);
  assert.ok(!('deck' in stA.state), 'the view never leaks the deck');

  const jokerOpen = await c('/match/find', { game: 'matatu', stake: 1000, variant: 'joker54' }, y);
  assert.equal(jokerOpen.status, 'open', 'the joker match is still waiting, not paired with the draft');
  const stX = await c(`/match/state?id=${other.id}`, null, x);
  assert.equal(stX.status, 'open', "x's draft match is untouched by the classic pairing");

  // Forfeit settlement still pays 1,900 on a 1,000 stake in a variant match.
  const ff = await c('/match/forfeit', { id: open.id }, a);
  assert.equal(ff.winner, 2);
  assert.equal(ff.payout, 1900);
});
