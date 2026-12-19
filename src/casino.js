// Server-side casino. Every outcome is drawn with node:crypto RNG here — the client
// never decides a result. Slots/keno/lotto paytables are tuned to 78–95% RTP.
// NOTE for the operator: crypto.randomInt is cryptographically secure; regulator
// certification of the RNG is still a deployment requirement for real money.
const crypto = require('node:crypto');
const payoutMath = require('./payout');

const CAP = 50_000_000; // maximum single payout in UGX
// Platform charge on every wagered game's winnings (free practice games never
// reach win()). Solo rounds, matches and leagues apply the same rake in their
// own settlement paths. Set PLATFORM_RAKE_PCT=0 to disable. One definition
// lives in src/payout.js — the client is told the percentage via GET /config.
const RAKE = payoutMath.RAKE;
const ri = n => crypto.randomInt(n);
const pick = (weights, keys) => { // one weighted key
  let t = weights.reduce((a, b) => a + b, 0), r = crypto.randomInt(t);
  for (let i = 0; i < keys.length; i++) if ((r -= weights[i]) < 0) return keys[i];
  return keys[keys.length - 1];
};
const sample = (n, k) => { // k distinct values from 1..n
  const pool = Array.from({ length: n }, (_, i) => i + 1), out = [];
  for (let i = 0; i < k; i++) out.push(pool.splice(crypto.randomInt(pool.length), 1)[0]);
  return out;
};
const deck52 = () => { // full shuffled deck — draws may repeat ranks, never exact cards
  const d = Array.from({ length: 52 }, (_, i) => i);
  for (let i = 51; i > 0; i--) { const j = crypto.randomInt(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
  return d;
};
const card52 = c => ({ r: c % 13, s: Math.floor(c / 13) });

module.exports = ({ db, post, need, money, balance, canPlay, jackpot }) => {
  db.exec(`CREATE TABLE IF NOT EXISTS casino_rounds(
    id INTEGER PRIMARY KEY, user INT, game TEXT, stake INT, state TEXT, status TEXT DEFAULT 'live',
    at TEXT DEFAULT CURRENT_TIMESTAMP)`);

  const get = (q, ...a) => db.prepare(q).get(...a);
  const run = (q, ...a) => db.prepare(q).run(...a);
  const all = (q, ...a) => db.prepare(q).all(...a);
  const bet = (u, amount) => {
    canPlay(u.id);
    const s = money(amount);
    need(balance(u.id) >= s, 'Insufficient balance');
    post(u.id, -s, 'casino_stake', crypto.randomUUID());
    // Every staked house-game bet feeds the daily jackpot and takes the
    // player's single daily draw (src/jackpot.js). The route wrapper below
    // attaches a hit to this bet's response.
    if (jackpot) jackpot.onStake(u.id, s);
    return s;
  };
  const win = (u, game, amt, stake = 0) => {
    // The platform charge applies to the PROFIT of a winning round only —
    // never to the returned stake, so a winning bet can never pay out below
    // the stake itself. Solo rounds, matches and leagues apply the same rake
    // in their own settlement paths. Set PLATFORM_RAKE_PCT=0 to disable.
    const profit = Math.max(0, amt - stake);
    const net = amt > 0 ? Math.min(amt - Math.floor(profit * RAKE), CAP) : 0;
    if (net > 0) post(u.id, net, `${game}_win`, crypto.randomUUID());
    // The routes spread this last, so every response reports the charged payout.
    return { payout: net, balance: balance(u.id) };
  };
  const round = (u, game, stake, state, status = 'live') => {
    const id = run("INSERT INTO casino_rounds(user,game,stake,state) VALUES(?,?,?,?)", u.id, game, stake, JSON.stringify(state)).lastInsertRowid;
    if (status !== 'live') run("UPDATE casino_rounds SET status=? WHERE id=?", status, id);
    return id;
  };
  const load = (u, id, game) => {
    const r = get('SELECT * FROM casino_rounds WHERE id=? AND user=? AND game=?', id, u.id, game);
    need(r, 'Round not found');
    return { ...r, state: JSON.parse(r.state) };
  };
  const settle = (r, status) => run("UPDATE casino_rounds SET status=?, state=? WHERE id=?", status, JSON.stringify(r.state), r.id);
  // resolve a caller's abandoned live round when its deadline has passed (crash)
  const sweep = u => {
    const live = get("SELECT * FROM casino_rounds WHERE user=? AND game='crash' AND status='live'", u.id);
    if (!live) return;
    const s = JSON.parse(live.state);
    if (Date.now() >= s.deadline) { settle({ id: live.id, state: { ...s, busted: true } }, 'busted'); return { busted: true, cp: s.cp }; }
    return null;
  };

  const routes = {
    'POST /play/dice': (b, u) => { // roll 0-99; win chance = target (under) or 99-target (over); 1% edge
      const chance = b.dir === 'over' ? 99 - b.target : b.target;
      need(Number.isInteger(b.target) && b.target >= 2 && b.target <= 98, 'Target must be 2 to 98');
      need(['over', 'under'].includes(b.dir), 'Pick over or under');
      const stake = bet(u, b.stake);
      const roll = ri(100), won = b.dir === 'over' ? roll > b.target : roll < b.target;
      // Gross via the shared math module; win() applies the platform charge.
      const payout = won ? payoutMath.grossRatio(stake, 99, chance) : 0;
      return { roll, won, payout, winChance: chance, grossMult: 99 / chance, ...win(u, 'dice', payout, stake) };
    },

    'POST /play/slots': (b, u) => { // 3 weighted reels, ~92% RTP
      const SYM = ['⭐', '7️⃣', '💎', '🔔', '🍋', '🍒'], W = [1, 2, 3, 5, 6, 6];
      const TRI = { '⭐': 80, '7️⃣': 40, '💎': 20, '🔔': 10, '🍋': 6, '🍒': 6 };
      const PAIR = { '🍒': 2, '🔔': 2 };
      const stake = bet(u, b.stake);
      const reels = [0, 0, 0].map(() => pick(W, SYM));
      let mult = 0, line = '';
      if (reels[0] === reels[1] && reels[1] === reels[2]) { mult = TRI[reels[0]]; line = 'Triple!'; }
      else if (reels[0] === reels[1] || reels[1] === reels[2] || reels[0] === reels[2]) {
        const s = [reels[0], reels[1], reels[2]].find(x => PAIR[x] && reels.filter(y => y === x).length >= 2);
        if (s) { mult = PAIR[s]; line = 'Pair!'; }
      }
      const payout = Math.min(Math.floor(stake * mult), CAP);
      return { reels, line, payout, ...win(u, 'slots', payout, stake) };
    },

    'POST /play/roulette': (b, u) => { // European single-zero wheel
      const RED = [1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36];
      const kind = b.bet && b.bet.kind;
      need(['straight', 'red', 'black', 'odd', 'even', 'low', 'high', 'dozen'].includes(kind), 'Unknown bet');
      // Validate the bet BEFORE the ball lands: a bad dozen can never be
      // charged and then lost on a zero.
      if (kind === 'dozen') need([1, 2, 3].includes(b.bet.n), 'Dozen 1-3');
      const pocket = ri(37);
      const isRed = RED.includes(pocket);
      let mult = 0;
      if (kind === 'straight') { need(Number.isInteger(b.bet.n) && b.bet.n >= 0 && b.bet.n <= 36, 'Pick 0-36'); mult = pocket === b.bet.n ? 36 : 0; }
      else if (pocket !== 0) {
        if (kind === 'red') mult = isRed ? 2 : 0;
        if (kind === 'black') mult = isRed ? 0 : 2;
        if (kind === 'odd') mult = pocket % 2 ? 2 : 0;
        if (kind === 'even') mult = pocket % 2 ? 0 : 2;
        if (kind === 'low') mult = pocket <= 18 ? 2 : 0;
        if (kind === 'high') mult = pocket >= 19 ? 2 : 0;
        if (kind === 'dozen') mult = Math.ceil(pocket / 12) === b.bet.n ? 3 : 0;
      }
      const stake = bet(u, b.stake);
      const payout = Math.min(stake * mult, CAP);
      return { pocket, isRed, payout, ...win(u, 'roulette', payout, stake) };
    },

    'POST /play/lotto': (b, u) => { // pick 5 of 36, house draws 5; ~83% RTP, wins capped
      need(Array.isArray(b.picks) && b.picks.length === 5, 'Pick exactly 5 numbers');
      const picks = [...new Set(b.picks)];
      need(picks.length === 5 && picks.every(n => Number.isInteger(n) && n >= 1 && n <= 36), 'Numbers must be distinct, 1 to 36');
      const stake = bet(u, b.stake);
      const drawn = sample(36, 5);
      const matches = picks.filter(n => drawn.includes(n)).length;
      const TBL = { 5: 100000, 4: 500, 3: 10, 2: 2 };
      const payout = Math.min(Math.floor(stake * (TBL[matches] || 0)), CAP);
      return { drawn, matches, payout, ...win(u, 'lotto', payout, stake) };
    },

    'POST /play/keno': (b, u) => { // pick 1-10 of 40, house draws 10; ~80-95% RTP
      need(Array.isArray(b.picks) && b.picks.length >= 1 && b.picks.length <= 10, 'Pick 1 to 10 numbers');
      // Duplicates must be rejected, not silently deduplicated into a smaller bet.
      need(new Set(b.picks).size === b.picks.length, 'Numbers must be distinct, 1 to 40');
      const picks = b.picks;
      const n = picks.length;
      need(picks.every(x => Number.isInteger(x) && x >= 1 && x <= 40), 'Numbers must be distinct, 1 to 40');
      const TBL = {
        1: { 1: 3.8 }, 2: { 2: 14 }, 3: { 3: 42, 2: 2 }, 4: { 4: 130, 3: 8, 2: 1 },
        5: { 5: 800, 4: 15, 3: 2, 2: 1 }, 6: { 6: 2800, 5: 150, 4: 7, 3: 2 },
        7: { 7: 5000, 6: 330, 5: 33, 4: 5, 3: 2 }, 8: { 8: 18000, 7: 1200, 6: 120, 5: 15, 4: 6 },
        9: { 9: 42000, 8: 3350, 7: 335, 6: 34, 5: 8, 4: 4 }, 10: { 10: 60000, 9: 3000, 8: 300, 7: 60, 6: 15, 5: 6, 4: 3 },
      };
      const stake = bet(u, b.stake);
      const drawn = sample(40, 10);
      const matches = picks.filter(x => drawn.includes(x)).length;
      const payout = Math.min(Math.floor(stake * (TBL[n][matches] || 0)), CAP);
      return { drawn, matches, payout, ...win(u, 'keno', payout, stake) };
    },

    'POST /play/numbers': (b, u) => { // local lucky-digit game: exact digit 8.5x, or odd/even coin flip 1.95x
      // Validate the bet shape BEFORE debiting: a malformed pick must never
      // cost the player their stake.
      need(b.mode === 'digit' || b.mode === 'oddEven', 'Pick digit or oddEven');
      need(b.mode !== 'digit' || (Number.isInteger(b.pick) && b.pick >= 0 && b.pick <= 9), 'Pick a digit 0-9');
      need(b.mode !== 'oddEven' || ['odd', 'even'].includes(b.pick), 'Pick odd or even');
      const stake = bet(u, b.stake);
      if (b.mode === 'digit') {
        const drawn = ri(10), won = drawn === b.pick;
        const payout = won ? Math.floor(stake * 8.5) : 0;
        return { drawn, won, payout, ...win(u, 'numbers', payout, stake) };
      }
      const drawn = ri(10) + 1; // 1..10, five of each
      const won = (drawn % 2 === 1) === (b.pick === 'odd');
      const payout = won ? Math.floor(stake * 1.95) : 0;
      return { drawn, won, payout, ...win(u, 'numbers', payout, stake) };
    },

    'POST /play/poker': (b, u) => { // Jacks-or-Better 5-card draw; deal
      const stake = bet(u, b.stake);
      const deck = deck52();
      const cards = deck.splice(-5).map(card52);
      const id = round(u, 'poker', stake, { deck, cards });
      return { id, cards: cards.map(cardName), ...win(u, 'poker', 0) };
    },
    'GET /play/poker/state': (b, u) => { // a reloaded browser can resume its live hand
      const r = get("SELECT * FROM casino_rounds WHERE user=? AND game='poker' AND status='live'", u.id);
      if (!r) return { live: false };
      const st = JSON.parse(r.state);
      return { live: true, id: r.id, stake: r.stake, cards: st.cards.map(cardName) };
    },
    'POST /play/poker/draw': (b, u) => { // keep `hold` indices, replace the rest, evaluate
      const r = load(u, b.id, 'poker');
      need(r.status === 'live', 'Round already drawn');
      const hold = Array.isArray(b.hold) ? [...new Set(b.hold.filter(i => Number.isInteger(i) && i >= 0 && i < 5))] : [];
      const kept = r.state.cards.filter((_, i) => hold.includes(i));
      // splice(-0) removes the whole deck: never draw when all five are held.
      const fresh = kept.length < 5 ? r.state.deck.splice(-(5 - kept.length)).map(card52) : [];
      const cards = [...kept, ...fresh];
      const mult = pokerMult(cards);
      const payout = Math.min(Math.floor(r.stake * mult), CAP);
      settle({ ...r, state: { deck: r.state.deck, cards, hold } }, 'settled');
      return { cards: cards.map(cardName), hand: pokerName(mult), payout, ...win(u, 'poker', payout, r.stake) };
    },

    'POST /play/blackjack': (b, u) => { // deal; dealer peeks for blackjack
      const stake = bet(u, b.stake);
      const deck = deck52();
      const cards = [deck.pop(), deck.pop()].map(card52), dealer = [deck.pop(), deck.pop()].map(card52);
      const pv = handVal(cards), dv = handVal(dealer);
      let state = { cards, dealer, deck }, status = 'live', outcome = null, payout = 0;
      if (pv === 21 || dv === 21) {
        status = 'settled';
        if (pv === 21 && dv === 21) { outcome = 'push'; post(u.id, stake, 'refund', crypto.randomUUID()); }
        else if (pv === 21) { outcome = 'blackjack'; payout = Math.floor(stake * 2.5); }
        else outcome = 'dealer_blackjack';
      }
      const id = round(u, 'blackjack', stake, { ...state, outcome }, status);
      // When the round ended immediately (natural/push/dealer blackjack) the
      // dealer's full hand is revealed — not just the up-card.
      return { id, cards: cards.map(cardName), dealerUp: cardName(dealer[0]), ...(outcome ? { dealer: dealer.map(cardName) } : {}), outcome, payout, ...win(u, 'blackjack', payout, stake) };
    },
    'GET /play/blackjack/state': (b, u) => { // a reloaded browser can resume its live hand
      const r = get("SELECT * FROM casino_rounds WHERE user=? AND game='blackjack' AND status='live'", u.id);
      if (!r) return { live: false };
      const s = JSON.parse(r.state);
      return { live: true, id: r.id, stake: r.stake, doubled: !!s.doubled, cards: s.cards.map(cardName), dealerUp: cardName(s.dealer[0]) };
    },
    'POST /play/blackjack/action': (b, u) => { // hit | stand | double
      const r = load(u, b.id, 'blackjack');
      need(r.status === 'live', 'Round is over');
      const s = r.state;
      const st = a => { settle({ ...r, state: s }, a); };
      if (b.action === 'hit') {
        s.cards.push(card52(s.deck.pop()));
        if (handVal(s.cards) > 21) { st('busted'); return { cards: s.cards.map(cardName), outcome: 'bust', payout: 0, ...win(u, 'blackjack', 0) }; }
        if (handVal(s.cards) === 21) { st('live'); return routes['POST /play/blackjack/action']({ id: b.id, action: 'stand' }, u); }
        st('live');
        return { cards: s.cards.map(cardName), dealerUp: cardName(s.dealer[0]), ...win(u, 'blackjack', 0) };
      }
      if (b.action === 'double') {
        need(s.cards.length === 2, 'Double is first two cards only');
        canPlay(u.id); // a doubled stake is a new wager: self-exclusion and limits apply
        need(balance(u.id) >= r.stake, 'Insufficient balance');
        post(u.id, -r.stake, 'casino_stake', crypto.randomUUID());
        s.doubled = true;
        s.cards.push(card52(s.deck.pop()));
        if (handVal(s.cards) > 21) { st('busted'); return { cards: s.cards.map(cardName), outcome: 'bust', payout: 0, ...win(u, 'blackjack', 0) }; }
        st('live');
        return routes['POST /play/blackjack/action']({ id: b.id, action: 'stand' }, u);
      }
      need(b.action === 'stand', 'Unknown action');
      while (handVal(s.dealer) < 17) s.dealer.push(card52(s.deck.pop()));
      const pv = handVal(s.cards), dv = handVal(s.dealer);
      let outcome, payout = 0;
      if (dv > 21 || pv > dv) { outcome = 'win'; payout = (s.doubled ? r.stake * 2 : r.stake) * 2; }
      else if (pv === dv) { outcome = 'push'; post(u.id, s.doubled ? r.stake * 2 : r.stake, 'refund', crypto.randomUUID()); }
      else outcome = 'lose';
      payout = Math.min(Math.floor(payout), CAP);
      st('settled');
      return { cards: s.cards.map(cardName), dealer: s.dealer.map(cardName), outcome, payout, ...win(u, 'blackjack', payout, s.doubled ? r.stake * 2 : r.stake) };
    },

    'POST /play/crash': (b, u) => { // multiplier grows e^(0.25·t); house edge via the 1% instant bust
      // keep the rounds table small: drop finished rounds older than a day on each crash start
      db.exec("DELETE FROM casino_rounds WHERE status!='live' AND at < datetime('now','-1 day')");
      const swept = sweep(u);
      need(!swept, `Previous rocket busted at ${swept ? swept.cp : ''}x — new round required`, 409);
      need(!get("SELECT id FROM casino_rounds WHERE user=? AND game='crash' AND status='live'", u.id), 'A rocket is already in flight — cash out first', 409);
      const stake = bet(u, b.stake);
      const r = crypto.randomInt(1, 10001) / 10000; // (0,1)
      const cp = Math.min(10000, Math.max(1, Math.floor(0.99 / r * 100) / 100));
      const start = Date.now();
      const id = round(u, 'crash', stake, { cp, start, deadline: start + Math.log(cp) / 0.25 * 1000 });
      return { id, start, growth: 0.25, ...win(u, 'crash', 0) };
    },
    'POST /play/crash/status': (b, u) => { // with no id, returns the player's live round so a reload can reconnect
      const r = b.id ? load(u, b.id, 'crash')
        : get("SELECT * FROM casino_rounds WHERE user=? AND game='crash' AND status='live'", u.id);
      if (!r) return { busted: false, live: false };
      const state = typeof r.state === 'string' ? JSON.parse(r.state) : r.state;
      const row = { ...r, state };
      if (row.status !== 'live') return { busted: row.status === 'busted', cp: state.cp, settled: true };
      const now = Date.now();
      if (now >= state.deadline) { settle({ ...row, state: { ...state, busted: true } }, 'busted'); return { busted: true, cp: state.cp, settled: true }; }
      return { busted: false, live: true, id: row.id, start: state.start, growth: 0.25, mult: Math.exp(0.25 * (now - state.start) / 1000) };
    },
    'POST /play/crash/cashout': (b, u) => {
      const r = load(u, b.id, 'crash');
      need(r.status === 'live', 'Round is over');
      const now = Date.now();
      if (now >= r.state.deadline) { settle({ ...r, state: { ...r.state, busted: true } }, 'busted'); return { busted: true, cp: r.state.cp, ...win(u, 'crash', 0) }; }
      const mult = Math.min(Math.exp(0.25 * (now - r.state.start) / 1000), r.state.cp);
      const payout = Math.min(Math.floor(r.stake * mult), CAP);
      settle({ ...r, state: { ...r.state, cashed: mult } }, 'cashed');
      return { busted: false, mult: Math.round(mult * 100) / 100, payout, ...win(u, 'crash', payout, r.stake) };
    },
  };

  // Abandoned-hand sweeper: a player who closes the browser mid-hand (poker
  // waiting for a draw, blackjack waiting for stand) used to lose the stake and
  // leave the round 'live' forever. After 2 hours with no progress the stake is
  // refunded and the round closed. Crash rounds are excluded — they self-settle.
  function sweepRounds() {
    const stale = all("SELECT * FROM casino_rounds WHERE status='live' AND game!='crash' AND at < datetime('now','-2 hours')");
    let refunded = 0;
    for (const r of stale) {
      if (run("UPDATE casino_rounds SET status='abandoned' WHERE id=? AND status='live'", r.id).changes) {
        post(r.user, r.stake, 'refund', `round_abandoned:${r.id}`);
        refunded++;
      }
    }
    return { refunded };
  }

  // A jackpot hit pays before the route returns (the ledger is already
  // credited inside bet()); the wrapper surfaces it on that bet's response.
  const wrapped = {};
  for (const [k, h] of Object.entries(routes)) {
    wrapped[k] = jackpot
      ? (b, u) => {
          const r = h(b, u);
          const jw = jackpot.consumeWin(u.id);
          if (jw && r && typeof r === 'object') r.jackpot = jw;
          return r;
        }
      : h;
  }
  return { routes: wrapped, sweepRounds };
};

/* --- card helpers (r: 0..12 = 2..A, s: 0..3) --- */
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUITS = ['♠', '♥', '♦', '♣'];
const cardName = c => `${RANKS[c.r]}${SUITS[c.s]}`;
const handVal = cards => {
  let total = 0, aces = 0;
  for (const c of cards) { const v = c.r + 2; if (c.r === 12) { aces++; total += 11; } else total += Math.min(v, 10); }
  while (total > 21 && aces--) total -= 10;
  return total;
};
function pokerMult(cards) { // Jacks or Better paytable (× stake)
  const counts = {}, suits = new Set();
  for (const c of cards) { counts[c.r] = (counts[c.r] || 0) + 1; suits.add(c.s); }
  const groups = Object.values(counts).sort((a, b) => b - a);
  const ranksIn = Object.keys(counts).map(Number).sort((a, b) => a - b);
  const flush = suits.size === 1;
  let straight = ranksIn.length === 5 && ranksIn[4] - ranksIn[0] === 4;
  const wheel = ranksIn.join(',') === '0,1,2,3,12'; // A-5 straight
  if (wheel) straight = true;
  if (flush && straight && ranksIn[0] === 8) return 250; // royal (TJQKA: ranks 8..12)
  if (flush && straight) return 50;
  if (groups[0] === 4) return 25;
  if (groups[0] === 3 && groups[1] === 2) return 9;
  if (flush) return 6;
  if (straight) return 4;
  if (groups[0] === 3) return 3;
  if (groups[0] === 2 && groups[1] === 2) return 2;
  if (groups[0] === 2) { // jacks or better: J=9, Q=10, K=11, A=12
    const pairRank = +Object.keys(counts).find(k => counts[k] === 2);
    if (pairRank >= 9) return 1;
  }
  return 0;
}
const pokerName = m => ({ 250: 'Royal Flush', 50: 'Straight Flush', 25: 'Four of a Kind', 9: 'Full House', 6: 'Flush', 4: 'Straight', 3: 'Three of a Kind', 2: 'Two Pair', 1: 'Jacks or Better' }[m] || 'No win');
