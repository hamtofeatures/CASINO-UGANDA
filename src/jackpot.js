// GREENROOM Daily Jackpot — one progressive pot fed by every house game.
//
// Operator-locked rules (disclosed to players in the app):
//   - Funding: the house seeds the pot once (JACKPOT_SEED_UGX) and every
//     staked bet on any house game contributes JACKPOT_CUT_PCT of the stake.
//   - Chance: each player gets exactly ONE draw per calendar day (East
//     Africa Time), taken on their first staked house-game bet of the day.
//     The draw hits with probability 1/JACKPOT_ONE_IN (default 10,000 = 0.01%).
//   - Prize: the winner takes pot ÷ 3; the pot keeps the other two thirds.
//   - The ×3 lock: nobody can win until the pot is 3× the pay to be won —
//     before the first win that is 3 × JACKPOT_MIN_PRIZE_UGX, and after a
//     payout P the pot must regrow to 3 × P before the next win is possible.
//     A draw that hits while the pot is locked wins nothing (rule disclosed).
//
// The pot is the operator's reserve: contributions are pure accounting on the
// pot counter, and only the payout moves player money (as a jackpot_win ledger
// entry, which the tax base and session net already count via %_win).

const crypto = require('node:crypto');

module.exports = ({ db, post }) => {
  // Pot knobs are operator reserve figures, not player bets — they are parsed
  // directly and may sit below the 1,000 UGX minimum bet that money() enforces.
  const ugx = (v, dflt) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 ? n : dflt; };
  const SEED = ugx(process.env.JACKPOT_SEED_UGX, 300_000);
  const MIN_PRIZE = ugx(process.env.JACKPOT_MIN_PRIZE_UGX, 100_000);
  const CUT_PCT = Number(process.env.JACKPOT_CUT_PCT ?? 5);
  const ONE_IN = Math.max(1, Number(process.env.JACKPOT_ONE_IN) || 10_000);

  db.exec(`CREATE TABLE IF NOT EXISTS jackpot_state(
    id INTEGER PRIMARY KEY CHECK (id=1), pot INT, contributed INT DEFAULT 0, paid INT DEFAULT 0,
    last_payout INT DEFAULT 0, last_winner INT, last_at INT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS jackpot_rolls(
    user INT PRIMARY KEY, day TEXT, won INT DEFAULT 0, at INT)`);

  const get = (q, ...a) => db.prepare(q).get(...a);
  const run = (q, ...a) => db.prepare(q).run(...a);
  if (!get('SELECT pot FROM jackpot_state WHERE id=1')) {
    run('INSERT INTO jackpot_state(id,pot) VALUES(1,?)', SEED);
  }

  // The chance is per day in Uganda's timezone (EAT, UTC+3).
  const dayKey = () => new Date(Date.now() + 3 * 3600e3).toISOString().slice(0, 10);

  let pendingWin = null; // surfaced to the player by the route wrapper below

  // Called on every staked house-game bet: take the cut, then take the
  // player's single daily draw if they have not rolled today.
  const onStake = (userId, stake) => {
    const cut = Math.floor(stake * CUT_PCT / 100);
    if (cut > 0) run('UPDATE jackpot_state SET pot=pot+?, contributed=contributed+? WHERE id=1', cut, cut);
    const day = dayKey();
    const rolled = get('SELECT day FROM jackpot_rolls WHERE user=?', userId);
    if (rolled && rolled.day === day) return;
    run(`INSERT INTO jackpot_rolls(user,day,won,at) VALUES(?,?,0,?)
         ON CONFLICT(user) DO UPDATE SET day=excluded.day, won=0, at=excluded.at`, userId, day, Date.now());
    if (crypto.randomInt(ONE_IN) !== 0) return;
    const s = get('SELECT * FROM jackpot_state WHERE id=1');
    const gate = s.last_payout > 0 ? 3 * s.last_payout : 3 * MIN_PRIZE;
    if (s.pot < gate) return; // ×3 lock: the draw hits but wins nothing
    const prize = Math.min(Math.floor(s.pot / 3), 50_000_000);
    run('UPDATE jackpot_state SET pot=pot-?, paid=paid+?, last_payout=?, last_winner=?, last_at=? WHERE id=1',
      prize, prize, prize, userId, Date.now());
    run('UPDATE jackpot_rolls SET won=? WHERE user=?', prize, userId);
    post(userId, prize, 'jackpot_win', `jackpot:${day}:${userId}`);
    pendingWin = prize;
  };

  const status = (userId, userName) => {
    const s = get('SELECT * FROM jackpot_state WHERE id=1');
    const gate = s.last_payout > 0 ? 3 * s.last_payout : 3 * MIN_PRIZE;
    const rolled = get('SELECT day, won FROM jackpot_rolls WHERE user=?', userId);
    const today = rolled && rolled.day === dayKey();
    const w = s.last_winner ? get('SELECT phone FROM users WHERE id=?', s.last_winner) : null;
    const mask = n => n ? n.slice(0, 2) + '***' : null;
    return {
      pot: s.pot,
      prize: Math.floor(s.pot / 3),
      lockedUntil: gate,
      locked: s.pot < gate,
      cutPct: CUT_PCT,
      chanceOneIn: ONE_IN,
      minPrize: MIN_PRIZE,
      paid: s.paid,
      lastPayout: s.last_payout,
      lastWinner: w ? mask(w.phone || userName) : null,
      lastAt: s.last_at || 0,
      rolledToday: !!today,
      wonToday: today ? (rolled.won || 0) : 0,
    };
  };

  return { onStake, status, consumeWin: uid => { if (pendingWin != null) { const p = pendingWin; pendingWin = null; return p; } return null; } };
};
